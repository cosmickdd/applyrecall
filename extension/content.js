// ApplyRecall Content Script
// Inspects job context, detects application form fields across major ATS platforms,
// executes safe autofill with React/Vue change dispatching, and monitors application submissions.
//
// The script runs in every frame (all_frames: true). Frames cannot talk to each other,
// so each frame exposes window.__applyrecall and the background worker aggregates results
// across frames with chrome.scripting.executeScript.

(function () {
  if (window.__applyrecall_injected) return;
  window.__applyrecall_injected = true;

  const isTopFrame = (() => {
    try {
      return window.top === window;
    } catch (_) {
      return false;
    }
  })();

  if (isTopFrame) {
    console.log("[ApplyRecall] Intelligent content script active on:", window.location.href);
  }

  // ---------------------------------------------------------------- DOM helpers
  // Queries must see inside open shadow roots: Workday, Lever and Ashby all render
  // widgets inside custom elements, and document.querySelectorAll never enters them.

  function collectRoots(root, out) {
    out.push(root);
    let elements = [];
    try {
      elements = root.querySelectorAll ? root.querySelectorAll("*") : [];
    } catch (_) {
      elements = [];
    }
    for (const el of elements) {
      if (el.shadowRoot) collectRoots(el.shadowRoot, out);
    }
    return out;
  }

  function deepQueryAll(selector) {
    const results = [];
    const seen = new Set();
    for (const root of collectRoots(document, [])) {
      let found = [];
      try {
        found = root.querySelectorAll(selector);
      } catch (_) {
        found = [];
      }
      for (const el of found) {
        if (seen.has(el)) continue;
        seen.add(el);
        results.push(el);
      }
    }
    return results;
  }

  function deepFindByAttribute(attribute, value) {
    if (!value) return null;
    return deepQueryAll(`[${attribute}]`).find((el) => el.getAttribute(attribute) === value) || null;
  }

  function deepGetById(id) {
    if (!id) return null;
    return deepQueryAll("[id]").find((el) => el.id === id) || null;
  }

  function isRenderedBox(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.hidden || el.getClientRects().length === 0) return false;
    let style;
    try {
      style = window.getComputedStyle(el);
    } catch (_) {
      return true;
    }
    return !style || (style.visibility !== "hidden" && style.display !== "none");
  }

  function isVisible(el) {
    if (!isRenderedBox(el)) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    try {
      if (el.closest && el.closest("[aria-hidden='true'], [inert], [hidden]")) return false;
    } catch (_) {}
    return true;
  }

  function readValue(el) {
    if (!el) return "";
    if (
      (el.getAttribute && el.getAttribute("contenteditable") === "true") ||
      (el.getAttribute && el.getAttribute("role") === "textbox" && el.getAttribute("aria-multiline") === "true")
    ) {
      return (el.innerText || el.textContent || "").trim();
    }
    if (el.tagName === "SELECT" || el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      return (el.value || "").trim();
    }
    const text = (el.innerText || el.textContent || "").trim();
    if (isPlaceholderText(el, text)) return "";
    return text;
  }

  const PLACEHOLDER_TEXTS = [
    "select", "select...", "select…", "select one", "select one...", "select one…",
    "select an option", "choose", "choose...", "choose…", "choose one",
    "search", "search...", "please select", "pick one", "none", "-", "—", "---",
  ];

  function isPlaceholderText(el, text) {
    if (!text) return true;
    const lowered = text.toLowerCase();
    const placeholder = (
      el.getAttribute("aria-placeholder") ||
      el.getAttribute("data-placeholder") ||
      ""
    ).toLowerCase().trim();
    if (placeholder && lowered === placeholder) return true;
    return PLACEHOLDER_TEXTS.includes(lowered);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitFor(fn, timeout = 600, interval = 60) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started <= timeout) {
      try {
        last = fn();
        if (last && (!Array.isArray(last) || last.length > 0)) return last;
      } catch (_) {}
      await sleep(interval);
    }
    try {
      return fn();
    } catch (_) {
      return last;
    }
  }

  function formatCompanyName(raw) {
    if (!raw) return "";
    return raw
      .replace(/[-_]/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase())
      .trim();
  }

  // 1b. Contact discovery: real addresses printed on the job page (never generated)
  const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const EMAIL_BLOCKLIST = [
    "example.", "sentry.io", "wixpress.com", "domain.com", "email.com",
    "no-reply", "noreply", "donotreply", "yourname", "youremail", "name@",
    ".png", ".jpg", ".jpeg", ".svg", ".webp", "support@", "privacy@", "legal@"
  ];

  function looksLikeEmail(value) {
    const email = (value || "").trim().toLowerCase().replace(/^mailto:/, "").split("?")[0];
    if (!email || email.length > 254) return null;
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return null;
    if (EMAIL_BLOCKLIST.some((blocked) => email.includes(blocked))) return null;
    return email;
  }

  // first.last / first_last are people, which makes them referral contacts,
  // not another hiring inbox.
  function looksLikePerson(local) {
    return /^[a-z][a-z-]{1,20}[._][a-z][a-z-]{0,20}$/.test(local);
  }

  function contactKindFor(email) {
    const local = email.split("@")[0];
    if (/recruit|talent|sourcer|hiring/.test(local)) return "recruiter";
    if (/^(careers?|jobs?|apply|applications?|hiring)/.test(local)) return "hr";
    if (/^(hr|people|humanresources)/.test(local)) return "hr";
    if (looksLikePerson(local)) return "referral";
    return "other";
  }

  function extractEmailContacts(company) {
    const scored = new Map();
    const companySlug = (company || "").toLowerCase().replace(/[^a-z0-9]/g, "");

    const add = (raw) => {
      const email = looksLikeEmail(raw);
      if (!email) return;
      const [local, domain] = email.split("@");
      let score = 0;
      if (companySlug && domain.replace(/[^a-z0-9]/g, "").includes(companySlug.slice(0, 6))) score += 3;
      if (/^(careers?|jobs?|hiring|talent|recruit|hr|people)/.test(local)) score += 2;
      if (looksLikePerson(local)) score += 1;
      if (/\.(edu|gov)$/.test(domain)) score -= 3;
      const current = scored.get(email);
      if (!current || current.score < score) {
        scored.set(email, { email, kind: contactKindFor(email), score });
      }
    };

    // A. Explicit mailto links (highest intent)
    document.querySelectorAll('a[href^="mailto:"]').forEach((link) => {
      add(link.getAttribute("href"));
      const label = (link.textContent || "").trim();
      if (label.includes("@")) add(label);
    });

    // B. Schema.org JobPosting / organization contact details
    document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
      try {
        const data = JSON.parse(script.textContent);
        const items = Array.isArray(data) ? data : [data];
        items.forEach((item) => {
          const org = item && item.hiringOrganization;
          if (!org) return;
          add(org.email);
          const points = Array.isArray(org.contactPoint)
            ? org.contactPoint
            : org.contactPoint
              ? [org.contactPoint]
              : [];
          points.forEach((point) => add(point && point.email));
        });
      } catch (_) {}
    });

    // C. Addresses printed in the page copy (recruiter signatures, "contact us" blocks)
    const visibleText = document.body ? document.body.innerText.slice(0, 30000) : "";
    (visibleText.match(EMAIL_PATTERN) || []).forEach((match) => add(match));

    // Unrelated addresses (wrong domain, no hiring role, not a person) score zero and
    // are dropped, so generic inboxes cannot crowd out a named referral contact.
    return Array.from(scored.values())
      .filter((candidate) => candidate.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map(({ email, kind }) => ({ email, kind }));
  }

  const PORTAL_NOISE_RE = /^(internshala|unstop|superset|join\s*superset|joinsuperset|wellfound|angel\.?co|naukri(?:\.com)?|linkedin|indeed)$/i;

  function cleanPortalText(raw) {
    return (raw || "").replace(/\s+/g, " ").trim();
  }

  function isPortalBrand(value) {
    const cleaned = cleanPortalText(value);
    return !cleaned || PORTAL_NOISE_RE.test(cleaned);
  }

  function firstVisibleText(selectors, root = document, includeAriaHiddenBg = false) {
    for (const sel of selectors) {
      let nodes = [];
      try {
        nodes = root.querySelectorAll(sel);
      } catch (_) {
        nodes = [];
      }
      for (const node of nodes) {
        if (!(includeAriaHiddenBg ? isRenderedBox(node) : isVisible(node))) continue;
        const text = cleanPortalText(node.innerText || node.textContent || "");
        if (text && text.length >= 2 && text.length <= 140) return text;
      }
    }
    return "";
  }

  function extractIndianPortalContext(atsPlatform, pathname) {
    let company = "";
    let position = "";
    let location = "";

    if (atsPlatform === "Internshala") {
      position = firstVisibleText([
        ".profile .heading_4_5",
        ".heading_section h1",
        ".internship_details h1",
        ".job_details h1",
        ".profile h1",
        "h1",
      ]);
      const rawComp = firstVisibleText([
        ".company_name a",
        ".company_name",
        ".company-name",
        "a.link_display_like_text[href*='employer']",
        "a[href*='/company/']",
        "[class*='company_name']",
      ]);
      if (!isPortalBrand(rawComp)) company = rawComp;
      location = firstVisibleText(["#location_names a", "#location_names", ".location_link"]);
      if (!company) {
        const slugMatch = pathname.match(/-at-([a-z0-9-]+?)(?:\d+)?\/?$/i);
        if (slugMatch && !isPortalBrand(slugMatch[1])) {
          company = formatCompanyName(slugMatch[1]);
        }
      }
    } else if (atsPlatform === "Unstop") {
      position = firstVisibleText([
        "[role='dialog'] h1",
        "[role='dialog'] h2",
        ".cptn h1",
        "main h1",
        "h1",
      ]);
      const rawComp = firstVisibleText([
        "a[href*='/c/']",
        "[class*='organization']",
        "[class*='organisation']",
        "[class*='company-name']",
        "[class*='companyName']",
        ".cptn .sub-heading",
        ".cptn a",
      ]);
      if (!isPortalBrand(rawComp)) company = rawComp;
    } else if (atsPlatform === "Superset") {
      const dialog = document.querySelector("[role='dialog']");
      const scope = dialog || document.querySelector("main") || document;
      const posSelectors = [
        "[data-testid*='job-title' i]",
        "[data-testid*='profile-title' i]",
        "[class*='jobTitle' i]",
        "[class*='job-title' i]",
        "h1",
        "h2",
      ];
      const compSelectors = [
        "[data-testid*='company' i]",
        "[class*='companyName' i]",
        "[class*='company-name' i]",
        "[class*='organization' i]",
      ];
      const rawPos =
        firstVisibleText(posSelectors, scope) ||
        firstVisibleText(posSelectors, document, true);
      if (rawPos && !/^(complete application|apply now|application form|job profile|superset)$/i.test(rawPos)) {
        position = rawPos;
      }
      const rawComp =
        firstVisibleText(compSelectors, scope) ||
        firstVisibleText(compSelectors, document, true);
      if (!isPortalBrand(rawComp)) company = rawComp;
    } else if (atsPlatform === "Wellfound") {
      position = firstVisibleText(["h1"]);
      const rawComp = firstVisibleText(["[data-test*='CompanyName']", "a[href*='/company/'] h2", "a[href*='/company/']"]);
      if (!isPortalBrand(rawComp)) company = rawComp;
    } else if (atsPlatform === "Naukri") {
      position = firstVisibleText([".jd-header-title", "h1"]);
      const rawComp = firstVisibleText([".jd-header-comp-name a", ".jd-header-comp-name"]);
      if (!isPortalBrand(rawComp)) company = rawComp;
    }

    return { company, position, location };
  }

  // 1. Intelligent Job Detection across Web, Schema.org, Indian portals, and ATS platforms
  function extractJobContext() {
    let company = "";
    let position = "";
    let description = "";
    let location = "";
    let employmentType = "";
    let source = window.location.hostname.replace("www.", "");
    let atsPlatform = "Web Listing";
    const hostname = window.location.hostname.toLowerCase();
    const pathname = window.location.pathname;

    // A. Detect Known ATS & Job Platforms
    if (hostname.includes("greenhouse.io")) {
      atsPlatform = "Greenhouse";
      const parts = pathname.split("/").filter(Boolean);
      if (parts.length > 0 && parts[0] !== "embed" && parts[0] !== "jobs") {
        company = formatCompanyName(parts[0]);
      } else if (parts.length > 1 && (parts[0] === "embed" || parts[0] === "jobs")) {
        company = formatCompanyName(parts[1]);
      }
    } else if (hostname.includes("lever.co")) {
      atsPlatform = "Lever";
      const parts = pathname.split("/").filter(Boolean);
      if (parts.length > 0) {
        company = formatCompanyName(parts[0]);
      }
    } else if (hostname.includes("ashbyhq.com")) {
      atsPlatform = "Ashby";
      const parts = pathname.split("/").filter(Boolean);
      if (parts.length > 0) {
        company = formatCompanyName(parts[0]);
      }
    } else if (hostname.includes("myworkdayjobs.com")) {
      atsPlatform = "Workday";
      const sub = hostname.split(".")[0];
      if (sub && sub !== "www") {
        company = formatCompanyName(sub);
      }
    } else if (hostname.includes("internshala.com")) {
      atsPlatform = "Internshala";
    } else if (hostname.includes("unstop.com")) {
      atsPlatform = "Unstop";
    } else if (hostname.includes("joinsuperset.com")) {
      atsPlatform = "Superset";
    } else if (hostname.includes("wellfound.com") || hostname.includes("angel.co")) {
      atsPlatform = "Wellfound";
    } else if (hostname.includes("naukri.com")) {
      atsPlatform = "Naukri";
    } else if (hostname.includes("smartrecruiters.com")) {
      atsPlatform = "SmartRecruiters";
    } else if (hostname.includes("taleo.net") || hostname.includes("oraclecloud.com")) {
      atsPlatform = "Oracle Taleo";
    } else if (hostname.includes("jobvite.com")) {
      atsPlatform = "Jobvite";
    } else if (hostname.includes("linkedin.com")) {
      atsPlatform = "LinkedIn";
    } else if (hostname.includes("indeed.com")) {
      atsPlatform = "Indeed";
    }

    const isSpaPortal = atsPlatform === "Unstop" || atsPlatform === "Superset";
    const isMultiEmployerBoard = [
      "Internshala", "Unstop", "Superset", "Wellfound", "Naukri", "LinkedIn", "Indeed",
    ].includes(atsPlatform);

    // B. Prefer live DOM on Indian portals first so SPA navigation or modals stay accurate
    if (["Internshala", "Unstop", "Superset", "Wellfound", "Naukri"].includes(atsPlatform)) {
      const portalMeta = extractIndianPortalContext(atsPlatform, pathname);
      if (portalMeta.company) company = portalMeta.company;
      if (portalMeta.position) position = portalMeta.position;
      if (portalMeta.location) location = portalMeta.location;
    }

    // C. Check JSON-LD for JobPosting (Highest fidelity for server-rendered & ATS pages)
    if (!isSpaPortal || !company || !position) {
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (const script of scripts) {
        try {
          const data = JSON.parse(script.textContent);
          const postings = Array.isArray(data) ? data : [data];
          for (const item of postings) {
            if (item["@type"] === "JobPosting") {
              position = position || item.title || item.name || "";
              if (!company && item.hiringOrganization && !isPortalBrand(item.hiringOrganization.name)) {
                company = item.hiringOrganization.name;
              }
              description = item.description || description;
              if (!location && item.jobLocation) {
                if (typeof item.jobLocation === "string") location = item.jobLocation;
                else if (item.jobLocation.address) {
                  const a = item.jobLocation.address;
                  location = [a.addressLocality, a.addressRegion, a.addressCountry].filter(Boolean).join(", ");
                }
              }
              employmentType = item.employmentType || employmentType;
              break;
            }
          }
        } catch (_) {}
      }
    }

    // D. Check Meta tags & Document Title (stripped of portal suffix)
    const stripPortalSuffix = (rawTitle) =>
      (rawTitle || "")
        .replace(/(?:\s*(?:\||\/\/|-|–)\s*(?:Internshala|Unstop|Superset|Join\s*Superset|Wellfound|Naukri(?:\.com)?|LinkedIn|Indeed))+$/i, "")
        .trim();

    if (!position || !company) {
      const ogTitle = stripPortalSuffix(
        document.querySelector('meta[property="og:title"]')?.content ||
        document.querySelector('meta[name="twitter:title"]')?.content ||
        document.title
      );
      if (ogTitle) {
        const atMatch = ogTitle.match(/^(.+?)\s+at\s+([^|\-–/:]+)$/i);
        const parts = atMatch ? [atMatch[1], atMatch[2]] : ogTitle.split(/ - | \| | \/\/ |: /i);
        if (parts.length >= 2) {
          if (!position) position = parts[0].trim();
          const candidateComp = parts[1].trim();
          if (!company && !isPortalBrand(candidateComp)) {
            company = formatCompanyName(candidateComp);
          }
        } else if (!position && !isPortalBrand(ogTitle)) {
          position = ogTitle;
        }
      }
    }

    // E. Check Headings & Document Title
    if (!position) {
      const h1 = document.querySelector("h1");
      if (h1 && h1.innerText.trim() && !isPortalBrand(h1.innerText.trim())) {
        position = h1.innerText.trim();
      } else {
        const cleanedDoc = stripPortalSuffix(document.title);
        position = (cleanedDoc ? cleanedDoc.split(/ - | \| /)[0].trim() : "") || "Applicant Role";
      }
    }

    if (!company && !isMultiEmployerBoard) {
      const hostParts = window.location.hostname.split(".");
      if (hostParts.length > 1) {
        const derived = formatCompanyName(hostParts[hostParts.length - 2]);
        if (!isPortalBrand(derived)) company = derived;
      } else {
        company = "Target Company";
      }
    }

    if (!description) {
      const jdNode =
        document.querySelector('[class*="job-description"], [class*="jobDescription"], [id*="job-description"], [data-testid*="job-description"], .internship_details, .detail_view, .about_company_desc, [class*="job-desc"]') ||
        document.querySelector("article") ||
        document.querySelector("main");
      if (jdNode && jdNode.innerText) {
        description = jdNode.innerText.replace(/\s+/g, " ").trim();
      }
    }

    return {
      company,
      position,
      job_url: window.location.href,
      source,
      ats_platform: atsPlatform,
      description: description.substring(0, 1800),
      location,
      employment_type: employmentType,
      contacts: extractEmailContacts(company)
    };
  }

  // 2. Sensitive Field Identification (Protects passwords, financial & identity secrets)
  function isSensitiveField(el) {
    const type = (el.type || "").toLowerCase();
    const name = (el.name || "").toLowerCase();
    const id = (el.id || "").toLowerCase();
    const autocomplete = (el.getAttribute("autocomplete") || "").toLowerCase();
    const prompt = (getFieldPrompt(el) || "").toLowerCase();

    if (type === "password" || type === "file") return true;

    const sensitiveTerms = [
      "password", "pwd", "token", "otp", "secret", "cvv", "creditcard",
      "cardnumber", "ssn", "socialsecurity", "social_security", "bank", "routing",
      "captcha", "recaptcha", "pin", "passcode"
    ];

    for (const term of sensitiveTerms) {
      if (name.includes(term) || id.includes(term) || autocomplete.includes(term) || prompt.includes(term)) {
        return true;
      }
    }
    return false;
  }

  // 3. Robust Field Label Resolution (Handles ARIA, containers, labels, and placeholders)
  function getFieldPrompt(el) {
    if (!el) return "";

    // A. Explicit <label for="id"> — searched inside the element's own root so
    //    labels inside shadow roots are found (document.querySelector misses them).
    if (el.id) {
      let root = null;
      try {
        root = el.getRootNode();
      } catch (_) {}
      if (root && root.querySelector) {
        let lbl = null;
        try {
          lbl = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        } catch (_) {}
        if (lbl && lbl.innerText.trim()) return lbl.innerText.trim();
      }
    }

    // B. Ancestor <label> wrapper
    const parentLabel = el.closest("label");
    if (parentLabel && parentLabel.innerText.trim()) {
      return parentLabel.innerText.trim();
    }

    // C. ARIA labelled-by attribute
    const ariaLabelledBy = el.getAttribute("aria-labelledby");
    if (ariaLabelledBy) {
      const texts = ariaLabelledBy
        .split(/\s+/)
        .map((id) => {
          const target = deepGetById(id);
          return target ? (target.innerText || target.textContent || "").trim() : "";
        })
        .filter(Boolean);
      if (texts.length > 0) return texts.join(" ");
    }

    // D. Direct ARIA label or title
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    if (el.getAttribute("title")) return el.getAttribute("title").trim();

    // E. Sibling or parent container label (Common in Internshala, MUI, Angular Material, Workday, Lever)
    const containerSel = [
      ".assessment_question",
      "[class*='assessment']",
      "[class*='question']",
      ".MuiFormControl-root",
      "mat-form-field",
      "[class*='form-field']",
      "[class*='form-item']",
      "[class*='form-control']",
      ".form-group",
      ".field",
      "[class*='field']",
      "[class*='input']",
      "[data-automation-id]",
    ].join(", ");
    const labelSel = [
      "mat-label",
      ".MuiInputLabel-root",
      ".MuiFormLabel-root",
      ".question_heading",
      "[class*='question_heading']",
      "[class*='question-heading']",
      "[class*='question-text']",
      "label",
      "[class*='label']",
      "[class*='title']",
      "[class*='prompt']",
      "legend",
    ].join(", ");

    let cursor = el;
    for (let depth = 0; cursor && cursor !== document.body && depth < 5; depth += 1) {
      const container = cursor.closest ? cursor.closest(containerSel) : null;
      if (!container || container === document.body) break;
      const fieldCount = deepQueryAllWithin(container, "input, textarea, select, [role='combobox']").filter(
        (candidate) => candidate.type !== "hidden" && candidate.getAttribute("aria-hidden") !== "true"
      ).length;
      if (fieldCount <= 3) {
        let candidates = [];
        try {
          candidates = Array.from(container.querySelectorAll(labelSel));
        } catch (_) {
          candidates = [];
        }
        const matchedLabel = candidates.find((node) => {
          if (node === el || (node.contains && node.contains(el))) return false;
          const txt = (node.innerText || node.textContent || "").trim();
          return txt.length > 0 && txt.length <= 350;
        });
        if (matchedLabel) {
          return (matchedLabel.innerText || matchedLabel.textContent || "").replace(/\s+/g, " ").trim();
        }
      }
      cursor = container.parentElement;
    }

    // F. Placeholder
    if (el.placeholder && el.placeholder.trim()) return el.placeholder.trim();

    // G. Name or ID attribute fallback
    if (el.name) return el.name.replace(/[-_]/g, " ").trim();
    if (el.id) return el.id.replace(/[-_]/g, " ").trim();

    return "";
  }

  // 4. Form Inspection
  const FIELD_SELECTOR = [
    "input",
    "textarea",
    "select",
    "[contenteditable='true']",
    "[role='textbox'][aria-multiline='true']",
    "[role='combobox']",
    "[aria-haspopup='listbox' i]",
    "[aria-haspopup='tree' i]",
    "mat-select",
  ].join(", ");

  const UNFILLABLE_TYPES = ["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "password"];
  const LISTBOX_POPUPS = ["listbox", "tree"];

  function isSearchOrFilterField(el) {
    if (!el) return false;
    const role = (el.getAttribute && el.getAttribute("role") ? el.getAttribute("role") : "").toLowerCase();
    if (role === "combobox" || (el.closest && el.closest("[role='combobox']"))) return false;
    const type = (el.type || "").toLowerCase();
    const hint = `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${(el.getAttribute && el.getAttribute("aria-label")) || ""}`.toLowerCase();
    if (el.closest && el.closest("[role='search'], nav, header") && !el.closest("[role='dialog'], main form")) {
      return true;
    }
    if ((type === "search" || hint.trim().startsWith("search")) && /^(?:search|find)\s+(?:internships|jobs|opportunities|companies|skills|courses)/i.test(el.placeholder || hint)) {
      return true;
    }
    return false;
  }

  function elementType(el) {
    if (
      (el.getAttribute && el.getAttribute("contenteditable") === "true") ||
      (el.getAttribute && el.getAttribute("role") === "textbox" && el.getAttribute("aria-multiline") === "true")
    ) {
      return "contenteditable";
    }
    if (el.tagName === "SELECT") return "select";
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return (el.type || "text").toLowerCase();
    return (el.getAttribute("role") || el.tagName).toLowerCase();
  }

  function isFillableField(el) {
    if (!el) return false;
    if (isSearchOrFilterField(el)) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : "";

    if (tag === "input") {
      const type = (el.type || "text").toLowerCase();
      if (UNFILLABLE_TYPES.includes(type)) return false;
    } else if (tag === "button" || tag === "div" || tag === "span" || tag === "mat-select") {
      const popup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (tag === "mat-select") return true;
      if (!LISTBOX_POPUPS.includes(popup) && role !== "combobox") return false;
    }

    if (isSensitiveField(el)) return false;
    return true;
  }

  function inspectPageFormFields() {
    const actionableFields = [];
    const essayFields = [];

    for (const el of deepQueryAll(FIELD_SELECTOR)) {
      if (!isFillableField(el)) continue;
      if (!isVisible(el)) continue;

      const prompt = getFieldPrompt(el);
      const isContentEditable =
        el.getAttribute("contenteditable") === "true" ||
        (el.getAttribute("role") === "textbox" && el.getAttribute("aria-multiline") === "true");
      const isLongText = isContentEditable || el.tagName.toLowerCase() === "textarea" || (el.type === "text" && (prompt.length > 30 || (el.rows && el.rows > 2)));
      const currentValue = readValue(el);
      const rawMaxLen = el.getAttribute("maxlength");
      const maxChars = rawMaxLen && /^\d+$/.test(rawMaxLen) && parseInt(rawMaxLen, 10) > 0
        ? parseInt(rawMaxLen, 10)
        : null;

      const fieldInfo = {
        id: el.id || "",
        name: el.name || "",
        type: elementType(el),
        prompt: prompt,
        isLongText: isLongText,
        maxChars: maxChars,
        currentValue: currentValue,
        hasValue: currentValue.length > 0
      };

      actionableFields.push(fieldInfo);

      if (isLongText && prompt) {
        essayFields.push(fieldInfo);
      }
    }

    return { fields: actionableFields, essayFields: essayFields };
  }

  // 5. Visual Highlighting on the live page
  function highlightElement(element) {
    if (!element || !element.style) return;
    const prevTransition = element.style.transition;
    const prevOutline = element.style.outline;
    const prevBg = element.style.backgroundColor;

    element.style.transition = "all 0.25s ease-in-out";
    element.style.outline = "2px solid #2563EB";
    element.style.backgroundColor = "#EFF6FF";

    setTimeout(() => {
      element.style.outline = "2px solid #10B981";
      element.style.backgroundColor = "#F0FDF4";
    }, 350);

    setTimeout(() => {
      element.style.outline = prevOutline || "";
      element.style.backgroundColor = prevBg || "";
      element.style.transition = prevTransition || "";
    }, 1800);
  }

  // 6. Native Value Assignment with React/Vue Synthetic Event Emulation
  function setNativeInputValue(element, strVal) {
    const valueSetter = Object.getOwnPropertyDescriptor(element, "value")?.set;
    const prototype = Object.getPrototypeOf(element);
    const prototypeValueSetter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;

    if (prototypeValueSetter && valueSetter !== prototypeValueSetter) {
      prototypeValueSetter.call(element, strVal);
    } else if (valueSetter) {
      valueSetter.call(element, strVal);
    } else {
      element.value = strVal;
    }
  }

  function setNativeValue(element, value) {
    if (!element || value === null || value === undefined) return false;
    const strVal = String(value);

    // Handle ContentEditable / multiline textbox elements
    if (
      element.getAttribute("contenteditable") === "true" ||
      (element.getAttribute("role") === "textbox" &&
        element.getAttribute("aria-multiline") === "true" &&
        element.tagName !== "TEXTAREA")
    ) {
      try {
        element.focus();
        element.innerText = strVal;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
        highlightElement(element);
        return true;
      } catch (_) {
        return false;
      }
    }

    // Handle Select Elements
    if (element.tagName && element.tagName.toLowerCase() === "select") {
      const candidates = Array.from(element.options).map((option) => ({
        label: option.text,
        value: option.value,
      }));
      const pick = pickBestOption(candidates, strVal);
      if (!pick) return false;

      element.selectedIndex = pick.index;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      element.dispatchEvent(new Event("blur", { bubbles: true }));
      highlightElement(element);
      return true;
    }

    // Handle Input and Textarea (React 16+ setter bypass)
    try {
      element.focus();
    } catch (_) {}

    setNativeInputValue(element, strVal);

    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.dispatchEvent(new Event("blur", { bubbles: true }));

    const verified = element.value === strVal;
    highlightElement(element);
    return verified;
  }

  // 7. Option matching (shared by native <select> and custom listboxes)
  const VALUE_ALIASES = {
    us: ["united states", "united states of america", "usa"],
    usa: ["united states", "united states of america"],
    uk: ["united kingdom", "great britain"],
    uae: ["united arab emirates"],
  };

  function normaliseOptionText(value) {
    return (value || "").toLowerCase().replace(/\s+/g, " ").replace(/[.,;]+$/, "").trim();
  }

  function scoreOption(label, value, desired) {
    const target = normaliseOptionText(desired);
    if (!target) return 0;
    const candidates = [normaliseOptionText(label), normaliseOptionText(value)].filter(Boolean);
    if (candidates.length === 0) return 0;
    if (candidates.some((candidate) => candidate === target)) return 100;
    if (candidates.some((candidate) => candidate.startsWith(target))) return 80;
    const aliases = VALUE_ALIASES[target] || [];
    if (aliases.length && candidates.some((candidate) => aliases.includes(candidate))) return 75;
    if (candidates.some((candidate) => candidate.includes(target))) return 60;
    return 0;
  }

  function pickBestOption(candidates, desired) {
    let best = null;
    candidates.forEach((candidate, index) => {
      const score = scoreOption(candidate.label, candidate.value, desired);
      if (score <= 0) return;
      const labelLength = (candidate.label || "").length;
      if (
        !best ||
        score > best.score ||
        (score === best.score && labelLength < (best.label || "").length)
      ) {
        best = { index, score, label: candidate.label, value: candidate.value };
      }
    });
    return best;
  }

  // 8. Custom dropdown support (MUI / Angular Material / Workday / Lever / Ashby listboxes)
  function getComboboxTrigger(el) {
    if (!el) return null;
    if (el.tagName === "SELECT" || el.tagName === "TEXTAREA") return null;

    const role = (el.getAttribute("role") || "").toLowerCase();
    const hasPopup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    const tag = (el.tagName || "").toLowerCase();

    if (role === "combobox" || tag === "mat-select") return el;
    if (hasPopup === "listbox" || hasPopup === "tree") return el;
    if (el.getAttribute("aria-expanded") && el.getAttribute("aria-controls")) return el;

    // Inputs/buttons wrapped in a custom-select container
    const wrapper = el.closest(
      "[role='combobox'], [class*='select__control'], [class*='combobox'], [class*='MuiSelect'], mat-select, [data-automation-id*='dropdown']"
    );
    if (wrapper) {
      const inner = wrapper.querySelector("[role='combobox'], [aria-haspopup='listbox' i], [aria-expanded]");
      return inner || wrapper;
    }
    return null;
  }

  const OPTION_SELECTOR = [
    "[role='option']",
    "li[role='option']",
    "mat-option",
    ".mat-mdc-option",
    ".MuiMenuItem-root",
    "[data-automation-id='promptOption']",
    "[role='listbox'] li",
    ".select__option",
    ".ant-select-item-option",
  ].join(", ");

  function visibleOptions(trigger) {
    const controlled = trigger ? trigger.getAttribute("aria-controls") : "";
    const container = controlled ? deepGetById(controlled) : null;
    const selector = container ? "[role='option'], li, [data-automation-id='promptOption']" : OPTION_SELECTOR;
    const roots = container ? [container] : collectRoots(document, []);

    const options = [];
    for (const root of roots) {
      let found = [];
      try {
        found = root.querySelectorAll(selector);
      } catch (_) {
        found = [];
      }
      for (const el of found) {
        if (options.includes(el)) continue;
        if (!isVisible(el)) continue;
        options.push(el);
      }
    }
    return options.slice(0, 400);
  }

  function simulateClick(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, view: window };
    try {
      if (typeof PointerEvent === "function") {
        el.dispatchEvent(new PointerEvent("pointerdown", opts));
        el.dispatchEvent(new PointerEvent("pointerup", opts));
      }
    } catch (_) {}
    try {
      el.dispatchEvent(new MouseEvent("mousedown", opts));
      el.dispatchEvent(new MouseEvent("mouseup", opts));
      el.dispatchEvent(new MouseEvent("click", opts));
    } catch (_) {}
  }

  function typeInto(el, value) {
    try {
      el.focus();
    } catch (_) {}
    setNativeInputValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    try {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
      el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "ArrowDown" }));
    } catch (_) {}
  }

  function verifyComboboxValue(trigger, target, label) {
    const expanded = (trigger.getAttribute("aria-expanded") || "").toLowerCase();
    if (expanded === "false") return true;
    const shown = readValue(target || trigger).toLowerCase();
    if (!shown) return false;
    const wanted = (label || "").toLowerCase();
    if (!wanted) return true;
    return shown.includes(wanted) || wanted.includes(shown);
  }

  async function fillCombobox(trigger, target, desired) {
    const clickTarget = trigger || target;
    if (!clickTarget) return false;

    const isTextInput =
      target &&
      target.tagName === "INPUT" &&
      ["", "text", "search"].includes((target.type || "").toLowerCase());

    // Typing first narrows long lists and opens many comboboxes by itself.
    if (isTextInput) typeInto(target, desired);

    let options = await waitFor(() => visibleOptions(clickTarget), 400);

    if (options.length === 0) {
      simulateClick(clickTarget);
      options = await waitFor(() => visibleOptions(clickTarget), 700);
    }

    if (options.length === 0) {
      // Free-text combobox (or a list that renders only after a keystroke).
      if (isTextInput) {
        typeInto(target, desired);
        options = await waitFor(() => visibleOptions(clickTarget), 500);
      }
      if (options.length === 0) {
        const typed = readValue(target);
        return typed.length > 0;
      }
    }

    const candidates = options.map((option) => ({
      label: (option.innerText || option.textContent || "").trim(),
      value: option.getAttribute("data-value") || option.getAttribute("value") || "",
    }));

    const pick = pickBestOption(candidates, desired);
    if (!pick) return false;

    simulateClick(options[pick.index]);
    await waitFor(
      () =>
        (clickTarget.getAttribute("aria-expanded") || "").toLowerCase() === "false" ||
        verifyComboboxValue(clickTarget, target, pick.label),
      350,
      50
    );

    return verifyComboboxValue(clickTarget, target, pick.label);
  }

  // 8b. Repeated section blocks (work experience, education)
  // Application forms repeat the same small field set once per job or school, so scalar
  // field mapping only ever fills the first copy. These helpers find the section, split it
  // into one block per entry, and fill block n from the profile's experience n.

  const HEADING_SELECTOR = [
    "h1", "h2", "h3", "h4", "h5", "h6", "legend", "[role='heading']",
    "[class*='section-title']", "[class*='sectionTitle']", "[class*='section-header']",
    "[data-automation-id*='sectionTitle']",
  ].join(", ");

  const SECTION_DEFS = {
    experience: {
      heading: /\b(work|professional|employment|relevant|industry)?\s*(experience|history)\b|\bemployment\b|\binternships?\b/i,
      add: /^(?:\+\s*)?add\s+(?:another\s+)?(?:work\s+)?(?:experience|employment|position|job|role)\b/i,
      patterns: [
        /\b(company|employer|organisation|organization|firm)\b/,
        /\b(job title|position|title|role|designation)\b/,
        /\b(start|from|end|to|until|dates?|month|year)\b/,
        /\b(description|responsibilit|duties|achievements?|accomplishments?|summary)\b/,
      ],
    },
    education: {
      heading: /\beducation\b|\bacademic (?:background|history|credentials)\b|\beducational background\b|\bqualifications?\b/i,
      add: /^(?:\+\s*)?add\s+(?:another\s+)?(?:education|school|degree|qualification)\b/i,
      patterns: [
        /\b(school|university|college|institution|academy)\b/,
        /\b(degree|qualification|diploma|bachelor|master|phd)\b/,
        /\b(field of study|major|discipline|subject|speciali[sz]ation|branch)\b/,
        /\b(graduation|completion|grad year|year)\b/,
      ],
    },
    projects: {
      heading: /\bprojects?\b|\bportfolio\b|\bside projects?\b|\bselected work\b|\bpersonal projects?\b/i,
      add: /^(?:\+\s*)?add\s+(?:another\s+)?(?:project|portfolio (?:piece|project))\b/i,
      patterns: [
        /\b(project|portfolio)\b/,
        /\b(technolog|tech stack|tools|skills|stack)/,
        /\b(url|link|github|demo|live)\b/,
        /\b(description|details|summary|about)\b/,
      ],
    },
  };

  // Headings that end a section. Entry sub-titles ("Senior Engineer") are deliberately
  // absent so a card with its own title still belongs to the section around it.
  const SECTION_BOUNDARY = new RegExp(
    [
      "\\b(work|professional|employment|relevant|industry)?\\s*(experience|history)\\b",
      "\\bemployment\\b",
      "\\binternships?\\b",
      "\\beducation\\b",
      "\\bacademic (background|history|credentials)\\b",
      "\\bprojects?\\b",
      "\\bportfolio\\b",
      "\\b(additional|extra)\\s+(information|details|questions)\\b",
      "\\bpersonal\\s+(information|details)\\b",
      "\\bcontact\\s+(information|details)\\b",
      "\\bskills\\b",
      "\\bcertifications?\\b",
      "\\breferences?\\b",
      "\\blinks?\\b",
      "\\bavailability\\b",
      "\\bwork authorization\\b",
    ].join("|"),
    "i"
  );

  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  function sortByDomOrder(elements) {
    return elements.sort((a, b) => {
      if (a === b) return 0;
      try {
        const position = a.compareDocumentPosition(b);
        if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
        if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      } catch (_) {}
      return 0;
    });
  }

  function deepQueryAllWithin(root, selector) {
    if (!root) return [];
    const results = [];
    const seen = new Set();
    for (const scope of collectRoots(root, [])) {
      let found = [];
      try {
        found = scope.querySelectorAll(selector);
      } catch (_) {
        found = [];
      }
      for (const el of found) {
        if (seen.has(el)) continue;
        seen.add(el);
        results.push(el);
      }
    }
    return results;
  }

  function headingText(el) {
    return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function regionNodes(region) {
    if (Array.isArray(region)) return region;
    return region ? [region] : [];
  }

  function fieldsWithin(region) {
    const seen = new Set();
    const results = [];
    for (const node of regionNodes(region)) {
      for (const el of deepQueryAllWithin(node, FIELD_SELECTOR)) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (!isFillableField(el) || !isVisible(el)) continue;
        results.push(el);
      }
    }
    return sortByDomOrder(results);
  }

  function describeField(el) {
    const extra = [
      el.name,
      el.id,
      el.getAttribute("aria-label"),
      el.placeholder,
      el.getAttribute("data-automation-id"),
      el.getAttribute("data-qa"),
      el.getAttribute("data-testid"),
    ]
      .filter(Boolean)
      .join(" ");
    const text = `${getFieldPrompt(el)} ${extra}`.toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
    return {
      text,
      type: (el.type || "").toLowerCase(),
      isLongText: el.tagName === "TEXTAREA" || el.getAttribute("contenteditable") === "true",
    };
  }

  function containsOtherSectionHeading(node, heading) {
    return deepQueryAllWithin(node, HEADING_SELECTOR).some((candidate) => {
      if (candidate === heading) return false;
      const text = headingText(candidate);
      if (!text || text.length > 80) return false;
      return SECTION_BOUNDARY.test(text);
    });
  }

  function isSectionHeadingElement(node) {
    if (!node || !node.tagName) return false;
    if (/^H[1-6]$/.test(node.tagName)) return true;
    if ((node.getAttribute("role") || "") === "heading") return true;
    const className = typeof node.className === "string" ? node.className : "";
    return /section-title|sectionTitle|section-header/i.test(className);
  }

  function containsSectionHeading(node) {
    // Only real headings count: a field container mentions "Project name" in its text too.
    const headings = isSectionHeadingElement(node) ? [node] : [];
    headings.push(...deepQueryAllWithin(node, HEADING_SELECTOR));
    return headings.some((candidate) => {
      const text = headingText(candidate);
      if (!text || text.length > 80) return false;
      return SECTION_BOUNDARY.test(text);
    });
  }

  function regionAfterHeading(heading) {
    const region = [];
    let node = heading.nextElementSibling;
    while (node) {
      if (isSectionHeadingElement(node)) break;
      region.push(node);
      if (containsSectionHeading(node)) break;
      node = node.nextElementSibling;
    }
    return region;
  }

  function sectionRegionFor(heading) {
    let node = heading.parentElement;
    let best = null;
    for (let depth = 0; node && node !== document.body && depth < 12; depth += 1) {
      if (containsOtherSectionHeading(node, heading)) break;
      if (fieldsWithin(node).length >= 2) best = node;
      node = node.parentElement;
    }
    if (best) return [best];

    // Flat layouts keep the heading and its fields as siblings, so the section has no
    // wrapping element; its fields are the heading's following siblings instead.
    const region = regionAfterHeading(heading);
    return fieldsWithin(region).length > 0 ? region : [];
  }

  function findSectionRoots(key) {
    const def = SECTION_DEFS[key];
    const regions = [];
    for (const heading of deepQueryAll(HEADING_SELECTOR)) {
      if (!isVisible(heading)) continue;
      const text = headingText(heading);
      if (!text || text.length > 80) continue;
      if (!def.heading.test(text)) continue;
      const region = sectionRegionFor(heading);
      if (region.length === 0) continue;
      if (regions.some((existing) => existing[0] === region[0])) continue;
      regions.push(region);
    }

    return regions.filter(
      (region) =>
        !regions.some(
          (other) => other !== region && other[0] !== region[0] && other[0].contains(region[0])
        )
    );
  }

  function nearestGroupContainer(el) {
    let node = el.parentElement;
    while (node && node !== document.body && node.parentElement) {
      if (fieldsWithin(node).length >= 2) return node;
      node = node.parentElement;
    }
    return el.parentElement || document.body;
  }

  function fieldIndexHint(el) {
    const raw = `${el.name || ""} ${el.id || ""}`;
    const bracket = raw.match(/\[(\d{1,2})\]/);
    if (bracket) return Number(bracket[1]);
    const separated = raw.match(/(?:^|[-_])(\d{1,2})(?=[-_]|$)/);
    if (separated) return Number(separated[1]);
    return null;
  }

  function lowestCommonAncestor(elements) {
    let node = elements[0].parentElement;
    while (node && node.parentElement && !elements.every((el) => node.contains(el))) {
      node = node.parentElement;
    }
    return node || elements[0].parentElement;
  }

  function splitBlocksByIndex(fields) {
    const groups = new Map();
    for (const el of fields) {
      const hint = fieldIndexHint(el);
      if (hint === null) return null;
      if (!groups.has(hint)) groups.set(hint, []);
      groups.get(hint).push(el);
    }
    if (groups.size < 2) return null;
    return Array.from(groups.keys())
      .sort((a, b) => a - b)
      .map((key) => ({
        el: lowestCommonAncestor(groups.get(key)),
        fields: sortByDomOrder(groups.get(key)),
        indexed: key,
      }));
  }

  function groupIntoBlocks(fields) {
    const assignment = new Map();
    const containers = [];
    for (const el of fields) {
      const container = nearestGroupContainer(el);
      assignment.set(el, container);
      if (!containers.includes(container)) containers.push(container);
    }

    const outer = containers.filter(
      (container) => !containers.some((other) => other !== container && other.contains(container))
    );

    // Flat forms (one wrapper around every entry) are split by the index in field names.
    if (outer.length <= 1) {
      const split = splitBlocksByIndex(fields);
      if (split) return split;
    }

    const blocks = new Map();
    for (const el of fields) {
      const own = assignment.get(el);
      const owner = outer.find((container) => container === own || container.contains(own)) || own;
      if (!blocks.has(owner)) blocks.set(owner, []);
      blocks.get(owner).push(el);
    }

    return Array.from(blocks.entries()).map(([el, members]) => ({
      el,
      fields: sortByDomOrder(members),
    }));
  }

  function blockMatches(def, fields) {
    const text = fields.map((el) => describeField(el).text).join(" | ");
    return def.patterns.filter((pattern) => pattern.test(text)).length >= 2;
  }

  function blocksInRoot(key, region) {
    const def = SECTION_DEFS[key];
    return groupIntoBlocks(fieldsWithin(region)).filter((block) => blockMatches(def, block.fields));
  }

  function parseLooseDate(raw) {
    const text = String(raw || "").trim();
    if (!text) return null;

    let year = "";
    const yearMatch = text.match(/(?:19|20)\d{2}/);
    if (yearMatch) year = yearMatch[0];

    let month = 0;
    const isoMatch = text.match(/(?:^|\D)((?:19|20)\d{2})[-/](\d{1,2})(?:\D|$)/);
    const slashMatch = text.match(/(?:^|\D)(\d{1,2})[-/]((?:19|20)\d{2})(?:\D|$)/);
    if (isoMatch) {
      month = Number(isoMatch[2]);
    } else if (slashMatch) {
      month = Number(slashMatch[1]);
    } else {
      const lower = text.toLowerCase();
      MONTH_NAMES.forEach((name, index) => {
        if (month) return;
        const short = name.slice(0, 3).toLowerCase();
        if (new RegExp(`\\b${short}`).test(lower)) month = index + 1;
      });
      if (!month && /\bsept/.test(lower)) month = 9;
    }

    if (month < 1 || month > 12) month = 0;

    const monthName = month ? MONTH_NAMES[month - 1] : "";
    const monthNumber = month ? String(month).padStart(2, "0") : "";
    return {
      year,
      month,
      monthName,
      monthNumber,
      iso: year ? `${year}-${monthNumber || "01"}-01` : "",
    };
  }

  function experienceDateValue(el, info, raw, label) {
    const parts = parseLooseDate(raw);
    if (!parts) return null;

    if (info.type === "month") return { label, value: parts.iso ? parts.iso.slice(0, 7) : "" };
    if (info.type === "date") return { label, value: parts.iso };

    const wantsMonth = /\bmonth\b/.test(info.text);
    const wantsYear = /\byear\b/.test(info.text);

    if (wantsMonth && !wantsYear) {
      return {
        label,
        value: parts.monthName || "",
        alternates: [parts.monthNumber, String(parts.month), parts.monthName.slice(0, 3)].filter(Boolean),
      };
    }
    if (wantsYear && !wantsMonth) {
      return { label, value: parts.year };
    }

    const pretty = [parts.monthName, parts.year].filter(Boolean).join(" ");
    return { label, value: pretty || String(raw).trim() };
  }

  function experienceFieldMapping(el, exp) {
    const info = describeField(el);
    const text = info.text;

    if (
      info.isLongText ||
      /\b(description|responsibilit|duties|achievements?|accomplishments?|summary of role)\b/.test(text)
    ) {
      return exp.description ? { label: "Description", value: exp.description } : null;
    }

    if (/\b(company|employer|organisation|organization|firm)\b/.test(text) && !/\b(url|website|link)\b/.test(text)) {
      return exp.company ? { label: "Company", value: exp.company } : null;
    }

    if (/\b(job title|position|title|role|designation)\b/.test(text)) {
      return exp.position ? { label: "Title", value: exp.position } : null;
    }

    if (/\b(start|from|begin)\b/.test(text) && /\b(date|month|year|time)\b/.test(text)) {
      return exp.start_date ? experienceDateValue(el, info, exp.start_date, "Start date") : null;
    }

    if (/\b(end|to|until|through|finish)\b/.test(text) && /\b(date|month|year|time)\b/.test(text)) {
      if (exp.is_current || !exp.end_date) return null;
      return experienceDateValue(el, info, exp.end_date, "End date");
    }

    return null;
  }

  function educationFromProfile(profile) {
    if (!profile) return null;
    const education = {
      college: profile.college || "",
      degree: profile.degree || "",
      branch: profile.branch || "",
      graduation_year: profile.graduation_year || "",
    };
    const filled = Object.values(education).filter(Boolean).length;
    return filled > 0 ? education : null;
  }

  function educationFieldMapping(el, education) {
    const info = describeField(el);
    const text = info.text;
    if (/\b(cgpa|sgpa|gpa|grade|marks|percentage|score|backlog|arrears?|level|type|honou?rs|distinction)\b/.test(text)) {
      return null;
    }

    if (/\b(graduation|grad|completion|passing|passout|pass out|end year|batch)\b/.test(text) && /\b(year|date|batch)\b/.test(text)) {
      return education.graduation_year ? { label: "Graduation year", value: education.graduation_year } : null;
    }
    if (/\b(school|university|college|institute|institution|academy)\b/.test(text)) {
      return education.college ? { label: "School", value: education.college } : null;
    }
    if (/\b(degree|qualification|diploma|course)\b/.test(text) && !/\bcoursework\b/.test(text)) {
      return education.degree ? { label: "Degree", value: education.degree } : null;
    }
    if (/\b(field of study|major|discipline|subject|speciali[sz]ation|branch|stream|department)\b/.test(text)) {
      return education.branch ? { label: "Field of study", value: education.branch } : null;
    }
    if (/\b(year|batch)\b/.test(text)) {
      return education.graduation_year ? { label: "Year", value: education.graduation_year } : null;
    }
    return null;
  }

  function usableExperiences(payload) {
    return Array.isArray(payload.experiences)
      ? payload.experiences.filter((exp) => exp && (exp.company || exp.position)).slice(0, 10)
      : [];
  }

  function usableProjects(payload) {
    return Array.isArray(payload.projects)
      ? payload.projects.filter((project) => project && project.name).slice(0, 10)
      : [];
  }

  // Fields that belong to a repeated block are owned by the per-entry pass; writing the
  // first entry into every block from the scalar rules would poison the later blocks.
  function sectionFieldSet(payload) {
    const fields = new Set();
    const collect = (key, hasData) => {
      if (!hasData) return;
      for (const region of findSectionRoots(key)) {
        for (const block of blocksInRoot(key, region)) {
          block.fields.forEach((el) => fields.add(el));
        }
      }
    };

    collect("experience", usableExperiences(payload).length > 0);
    collect("education", !!educationFromProfile(payload.profile));
    collect("projects", usableProjects(payload).length > 0);
    return fields;
  }

  function projectFieldMapping(el, project) {
    const info = describeField(el);
    const text = info.text;

    if (/\b(technolog|tech stack|tools|skills|stack|languages|frameworks)/.test(text)) {
      return project.technologies ? { label: "Technologies", value: project.technologies } : null;
    }
    if (/\b(url|link|github|demo|website|live)\b/.test(text)) {
      return project.project_url ? { label: "Project URL", value: project.project_url } : null;
    }
    if (info.isLongText || /\b(description|details|summary|about|responsibilit|what it does)\b/.test(text)) {
      return project.description ? { label: "Description", value: project.description } : null;
    }
    if (/\b(name|title)\b/.test(text)) {
      return project.name ? { label: "Project name", value: project.name } : null;
    }
    return null;
  }

  // A scalar field only takes the saved project's description when the prompt is
  // about the project itself. "Describe your project management experience" is an
  // essay question and belongs to the saved-answer library, not to entry one's blurb.
  const PROJECT_SUBJECT = /\bproject\b|\bportfolio (?:piece|project)\b/;
  const PROJECT_ESSAY = /\bexperience\b|\bmanag(?:e[sd]?|ing|ement)\b|\bleadership\b|\bstakeholders?\b|\btimelines?\b|\bbudgets?\b|\bplanning\b|\bcoordination\b|\bscheduling\b|\btracking\b/;
  const PROJECT_DESCRIPTION_ASK = /\b(describe|description|details?|summary|overview|about|what (?:it|this) does|tell (?:us|me) about|explain|walk (?:us|me) through|built|build|building|developed|developing|created|creating|shipped|shipping|worked on|working on|implemented|implementing|your work on)\b/;

  function asksAboutProjectItself(text) {
    return (
      PROJECT_SUBJECT.test(text) &&
      PROJECT_DESCRIPTION_ASK.test(text) &&
      !PROJECT_ESSAY.test(text)
    );
  }

  const PROJECT_TECH = /\btechnolog|\btech stack\b|\btool(?:s|ing)?\b|\bstack\b|\blanguages?\b|\bframeworks?\b/;

  // Same guard for the tech-stack value: "what project management tools do you
  // use" asks about process, not about the saved project's stack.
  function asksAboutProjectTechnologies(text) {
    return (
      PROJECT_SUBJECT.test(text) &&
      PROJECT_TECH.test(text) &&
      !PROJECT_ESSAY.test(text)
    );
  }

  function savedAnswerFor(el, prompt, matchedAnswers) {
    if (!matchedAnswers || matchedAnswers.length === 0) return null;

    for (const ansItem of matchedAnswers) {
      const isIdMatch = el.id && ansItem.fieldId && el.id === ansItem.fieldId;
      const isNameMatch = el.name && ansItem.fieldName && el.name === ansItem.fieldName;
      const isPromptMatch = prompt && ansItem.prompt && (
        prompt === ansItem.prompt.toLowerCase().trim() ||
        prompt.includes(ansItem.prompt.toLowerCase().trim()) ||
        ansItem.prompt.toLowerCase().trim().includes(prompt)
      );

      if (isIdMatch || isNameMatch || isPromptMatch) return ansItem;
    }
    return null;
  }

  function isCurrentCheckbox(el) {
    const label = el.closest("label");
    const text = `${describeField(el).text} ${label ? headingText(label) : ""}`.toLowerCase();
    return /current|present|ongoing|still work/.test(text);
  }

  function uncheckedBoxes(region) {
    const boxes = [];
    const seen = new Set();
    for (const node of regionNodes(region)) {
      for (const el of deepQueryAllWithin(node, "input[type='checkbox']")) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (!isVisible(el) || el.checked) continue;
        boxes.push(el);
      }
    }
    return boxes;
  }

  function markCurrent(block, region) {
    if (!block) return false;

    const local = uncheckedBoxes(block.el);
    const context = uncheckedBoxes(region);
    const pools = block.indexed !== undefined
      ? [context.filter((el) => fieldIndexHint(el) === block.indexed), local, context]
      : [local, context];

    const target = pools.map((pool) => pool.find(isCurrentCheckbox)).find(Boolean);
    if (!target) return false;

    simulateClick(target);
    if (!target.checked) {
      try {
        target.checked = true;
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
      } catch (_) {}
    }
    return true;
  }

  function findAddButton(region, key) {
    const def = SECTION_DEFS[key];
    const seen = new Set();
    const buttons = [];
    for (const node of regionNodes(region)) {
      const scoped = [];
      try {
        if (node.matches && node.matches("button, [role='button'], a[role='button']")) scoped.push(node);
      } catch (_) {}
      scoped.push(...deepQueryAllWithin(node, "button, [role='button'], a[role='button']"));
      for (const el of scoped) {
        if (seen.has(el)) continue;
        seen.add(el);
        buttons.push(el);
      }
    }
    return (
      buttons.find((el) => {
        if (!isVisible(el)) return false;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
        const text = headingText(el);
        if (!text || text.length > 40) return false;
        return def.add.test(text);
      }) || null
    );
  }

  async function fillBlockFields(block, mapper, prefix, forceOverwrite, result, filledEls) {
    let written = 0;

    for (const el of block.fields) {
      if (filledEls.has(el)) continue;
      const mapping = mapper(el);
      if (!mapping) continue;

      const candidates = [mapping.value, ...(mapping.alternates || [])]
        .filter((candidate) => candidate !== undefined && candidate !== null && String(candidate).trim().length > 0)
        .map((candidate) => String(candidate));
      if (candidates.length === 0) continue;

      const existing = readValue(el);
      if (existing && existing === candidates[0]) {
        // Already holds exactly this value (a scalar field filled in the same run).
        filledEls.add(el);
        continue;
      }

      const label = `${prefix} · ${mapping.label}`;
      if (existing && !forceOverwrite) {
        result.skippedCount += 1;
        result.skippedDetails.push({ label, existingValue: existing, reason: "field already has content" });
        continue;
      }

      const combobox = getComboboxTrigger(el);
      for (const candidate of candidates) {
        const success = combobox ? await fillCombobox(combobox, el, candidate) : setNativeValue(el, candidate);
        if (!success) continue;
        filledEls.add(el);
        result.filledCount += 1;
        result.filledDetails.push({ label, value: candidate });
        written += 1;
        break;
      }
    }

    return written;
  }

  async function fillRepeatedList(key, items, prefix, mapFor, forceOverwrite, result, filledEls, afterFill) {
    if (items.length === 0) return 0;

    let next = 0;
    for (const root of findSectionRoots(key)) {
      let blocks = blocksInRoot(key, root);
      let slot = 0;
      let clicks = 0;

      while (next < items.length && slot < 12) {
        if (slot >= blocks.length) {
          const addBtn = clicks < items.length ? findAddButton(root, key) : null;
          if (!addBtn) break;
          simulateClick(addBtn);
          clicks += 1;
          await sleep(400);
          blocks = blocksInRoot(key, root);
          if (slot >= blocks.length) break;
        }

        const item = items[next];
        const block = blocks[slot];
        await fillBlockFields(
          block,
          (el) => mapFor(el, item),
          `${prefix} ${next + 1}`,
          forceOverwrite,
          result,
          filledEls
        );
        if (afterFill) afterFill(block, root, item);
        next += 1;
        slot += 1;
      }
    }

    return next;
  }

  async function fillRepeatedSections(payload) {
    const result = { filledCount: 0, skippedCount: 0, filledDetails: [], skippedDetails: [] };
    const filledEls = new Set();
    const forceOverwrite = !!payload.forceOverwrite;
    const profile = payload.profile || {};

    const experiences = usableExperiences(payload);
    const projects = usableProjects(payload);
    const education = educationFromProfile(profile);

    await fillRepeatedList(
      "experience",
      experiences,
      "Experience",
      experienceFieldMapping,
      forceOverwrite,
      result,
      filledEls,
      (block, root, exp) => {
        if (exp.is_current) markCurrent(block, root);
      }
    );

    await fillRepeatedList(
      "projects",
      projects,
      "Project",
      projectFieldMapping,
      forceOverwrite,
      result,
      filledEls
    );

    if (education) {
      for (const root of findSectionRoots("education")) {
        const block = blocksInRoot("education", root)[0];
        if (!block) continue;
        await fillBlockFields(
          block,
          (el) => educationFieldMapping(el, education),
          "Education",
          forceOverwrite,
          result,
          filledEls
        );
        break;
      }
    }

    return result;
  }

  const autofilledEssayCache = new Map();

  // 9. Execute Smart Autofill with Protection for Existing Content
  async function executeAutofill(payload) {
    const { profile, matchedAnswers, fieldMappings, forceOverwrite } = payload || {};
    const result = { filledCount: 0, skippedCount: 0, filledDetails: [], skippedDetails: [] };
    if (!profile) return result;

    const projects = usableProjects(payload);
    const primaryProject = projects[0] || null;

    // Precompute profile fields
    const fullName = profile.full_name || `${profile.first_name || ""} ${profile.last_name || ""}`.trim();
    const firstName = profile.first_name || (fullName ? fullName.split(" ")[0] : "");
    const lastName = profile.last_name || (fullName ? fullName.split(" ").slice(1).join(" ") : "");

    const blockedFields = sectionFieldSet(payload);
    const scalarFields = deepQueryAll(FIELD_SELECTOR).filter((el) => !blockedFields.has(el));

    for (const el of scalarFields) {
      if (!isFillableField(el)) continue;
      if (!isVisible(el)) continue;

      const isContentEditable =
        el.getAttribute("contenteditable") === "true" ||
        (el.getAttribute("role") === "textbox" && el.getAttribute("aria-multiline") === "true");
      const prompt = getFieldPrompt(el).toLowerCase().trim();
      const name = (el.name || "").toLowerCase().replace(/[-_]/g, " ").trim();
      const id = (el.id || "").toLowerCase().replace(/[-_]/g, " ").trim();
      const placeholder = (el.placeholder || "").toLowerCase().replace(/[-_]/g, " ").trim();
      const autocomplete = (el.getAttribute("autocomplete") || "").toLowerCase().replace(/[-_]/g, " ").trim();
      const ariaLabel = (el.getAttribute("aria-label") || "").toLowerCase().replace(/[-_]/g, " ").trim();
      const dataAutomation = (el.getAttribute("data-automation-id") || el.getAttribute("data-qa") || el.getAttribute("data-testid") || "").toLowerCase().replace(/[-_]/g, " ").trim();

      const combined = `${prompt} ${name} ${id} ${placeholder} ${autocomplete} ${ariaLabel} ${dataAutomation}`.toLowerCase();
      const savedAnswer = savedAnswerFor(el, prompt, matchedAnswers);

      let fillVal = null;
      let matchedLabel = "";

      // 1. First Name
      if (
        combined.includes("first name") ||
        combined.includes("given name") ||
        combined.includes("firstname") ||
        autocomplete === "given name" ||
        name === "fname" ||
        id === "fname" ||
        name === "first" ||
        id === "first" ||
        dataAutomation.includes("firstname")
      ) {
        fillVal = firstName;
        matchedLabel = "First Name";
      }
      // 2. Last Name
      else if (
        combined.includes("last name") ||
        combined.includes("family name") ||
        combined.includes("surname") ||
        combined.includes("lastname") ||
        autocomplete === "family name" ||
        name === "lname" ||
        id === "lname" ||
        name === "last" ||
        id === "last" ||
        dataAutomation.includes("lastname")
      ) {
        fillVal = lastName;
        matchedLabel = "Last Name";
      }
      // 3. Full Name (only if not already matched as first/last name)
      else if (
        (combined.includes("full name") ||
         combined.includes("your name") ||
         combined.includes("legal name") ||
         combined.includes("candidate name") ||
         autocomplete === "name" ||
         name === "name" ||
         id === "name") &&
        !combined.includes("company")
      ) {
        fillVal = fullName;
        matchedLabel = "Full Name";
      }
      // 4. Email Address
      else if (
        el.type === "email" ||
        combined.includes("email") ||
        autocomplete === "email"
      ) {
        fillVal = profile.email;
        matchedLabel = "Email Address";
      }
      // 5. Phone Number
      else if (
        el.type === "tel" ||
        combined.includes("phone") ||
        combined.includes("mobile") ||
        combined.includes("telephone") ||
        combined.includes("whatsapp") ||
        combined.includes("contact no") ||
        combined.includes("contact number") ||
        combined.includes("cell") ||
        autocomplete === "tel"
      ) {
        fillVal = profile.phone;
        matchedLabel = "Phone Number";
      }
      // 6. City / Current Location
      else if (
        combined.includes("city") ||
        autocomplete === "address level2" ||
        combined.includes("current city") ||
        combined.includes("current location") ||
        combined.includes("present location") ||
        combined.includes("hometown")
      ) {
        fillVal = profile.city;
        matchedLabel = "City";
      }
      // 7. Country
      else if (
        combined.includes("country") ||
        autocomplete === "country" ||
        autocomplete === "country name"
      ) {
        fillVal = profile.country;
        matchedLabel = "Country";
      }
      // 8. University / College / Institute
      else if (
        combined.includes("college") ||
        combined.includes("university") ||
        combined.includes("school") ||
        combined.includes("institute") ||
        combined.includes("institution") ||
        combined.includes("alma mater") ||
        combined.includes("campus")
      ) {
        fillVal = profile.college;
        matchedLabel = "University";
      }
      // 9. Field of study / Major / Branch / Department / Stream
      else if (
        !/\b(cgpa|sgpa|gpa|percentage|marks|backlog|arrears?)\b/.test(combined) &&
        (combined.includes("field of study") ||
          combined.includes("major") ||
          combined.includes("branch") ||
          combined.includes("stream") ||
          combined.includes("department") ||
          combined.includes("discipline") ||
          combined.includes("specialization") ||
          combined.includes("specialisation"))
      ) {
        fillVal = profile.branch || profile.degree;
        matchedLabel = "Field of Study";
      }
      // 9b. Degree / Program / Course
      else if (
        !/\b(cgpa|sgpa|gpa|percentage|marks|backlog|arrears?)\b/.test(combined) &&
        (combined.includes("degree") ||
          combined.includes("program") ||
          combined.includes("qualification") ||
          (combined.includes("course") && !combined.includes("coursework")))
      ) {
        fillVal = profile.degree || profile.branch;
        matchedLabel = "Degree";
      }
      // 10. Graduation / Passout Year
      else if (
        !/\b(cgpa|sgpa|gpa|percentage|marks|backlog|arrears?)\b/.test(combined) &&
        (combined.includes("graduation year") ||
          combined.includes("grad year") ||
          combined.includes("year of graduation") ||
          combined.includes("expected graduation") ||
          combined.includes("completion year") ||
          combined.includes("passing year") ||
          combined.includes("year of passing") ||
          combined.includes("passout") ||
          combined.includes("pass out") ||
          /\bbatch\b/.test(combined))
      ) {
        fillVal = profile.graduation_year;
        matchedLabel = "Graduation Year";
      }
      // 11. LinkedIn URL
      else if (combined.includes("linkedin")) {
        fillVal = profile.linkedin_url;
        matchedLabel = "LinkedIn Profile";
      }
      // 12. GitHub URL
      else if (combined.includes("github")) {
        fillVal = profile.github_url;
        matchedLabel = "GitHub Profile";
      }
      // 13. Portfolio / Website
      else if (
        combined.includes("portfolio") ||
        combined.includes("website") ||
        combined.includes("personal site") ||
        combined.includes("personal url")
      ) {
        fillVal = profile.portfolio_url || (primaryProject ? primaryProject.project_url : "");
        matchedLabel = "Portfolio Website";
      }
      // 13b. Project name
      else if (
        primaryProject &&
        combined.includes("project") &&
        (combined.includes("name") || combined.includes("title"))
      ) {
        fillVal = primaryProject.name;
        matchedLabel = "Project Name";
      }
      // 13c. Project link
      else if (
        primaryProject &&
        combined.includes("project") &&
        (combined.includes("url") || combined.includes("link") || combined.includes("demo"))
      ) {
        fillVal = primaryProject.project_url;
        matchedLabel = "Project Link";
      }
      // 13d. Project technologies (a saved answer for the same prompt wins)
      else if (
        primaryProject &&
        !savedAnswer &&
        asksAboutProjectTechnologies(combined)
      ) {
        fillVal = primaryProject.technologies;
        matchedLabel = "Project Technologies";
      }
      // 13e. Project description (a saved answer for the same prompt wins)
      else if (
        primaryProject &&
        !savedAnswer &&
        asksAboutProjectItself(combined)
      ) {
        fillVal = primaryProject.description;
        matchedLabel = "Project Description";
      }
      // 14. Summary / Bio / About You
      else if (
        (el.tagName === "TEXTAREA" || isContentEditable) &&
        (combined.includes("summary") ||
         combined.includes("about you") ||
         combined.includes("about yourself") ||
         combined.includes("bio") ||
         combined.includes("tell us about yourself"))
      ) {
        fillVal = profile.summary;
        matchedLabel = "Professional Summary";
      }

      // 15. Check Matched Answers Library for Essay / Open Questions
      if (!fillVal && savedAnswer) {
        fillVal = savedAnswer.answerText;
        matchedLabel = savedAnswer.questionTitle || "Saved Answer";
      }

      // 16. Fallback to AI-mapped profile field labels for unfamiliar ATS prompts
      if (!fillVal && fieldMappings && prompt) {
        const rawPrompt = getFieldPrompt(el).trim();
        const mappedKey = fieldMappings[rawPrompt] || fieldMappings[prompt];
        if (mappedKey && profile[mappedKey]) {
          fillVal = profile[mappedKey];
          matchedLabel = rawPrompt || mappedKey;
        }
      }

      if (!fillVal) continue;

      // Safe check: do NOT overwrite non-empty fields unless forceOverwrite is enabled
      const existingVal = readValue(el);
      if (existingVal && existingVal !== fillVal && !forceOverwrite) {
        result.skippedCount++;
        result.skippedDetails.push({ label: matchedLabel, existingValue: existingVal, reason: "field already has content" });
        continue;
      }

      const combobox = getComboboxTrigger(el);
      const success = combobox
        ? await fillCombobox(combobox, el, fillVal)
        : setNativeValue(el, fillVal);

      if (success) {
        result.filledCount++;
        result.filledDetails.push({ label: matchedLabel, value: fillVal });
        if ((el.tagName === "TEXTAREA" || isContentEditable) && prompt) {
          autofilledEssayCache.set(el, { prompt: getFieldPrompt(el).trim(), filledValue: fillVal });
        }
      }
    }

    // Repeated entries (each job and school) are filled after the scalar pass, so the
    // education block inherits the same values without being written twice.
    const sectionResult = await fillRepeatedSections(payload);
    result.filledCount += sectionResult.filledCount;
    result.skippedCount += sectionResult.skippedCount;
    result.filledDetails.push(...sectionResult.filledDetails);
    result.skippedDetails.push(...sectionResult.skippedDetails);

    return result;
  }

  async function fillSingleField(payload) {
    const { fieldId, fieldName, prompt, value } = payload || {};
    let el = deepGetById(fieldId) || deepFindByAttribute("name", fieldName);

    if (!el && prompt) {
      el = deepQueryAll("[aria-label]").find((candidate) => candidate.getAttribute("aria-label") === prompt) || null;
    }
    if (!el && prompt) {
      const targetPrompt = prompt.trim().toLowerCase();
      el = deepQueryAll(FIELD_SELECTOR).find((candidate) =>
        isVisible(candidate) && getFieldPrompt(candidate).trim().toLowerCase() === targetPrompt
      ) || null;
    }
    if (!el) return { success: false };

    const combobox = getComboboxTrigger(el);
    const success = combobox
      ? await fillCombobox(combobox, el, value)
      : setNativeValue(el, value);
    if (success && (el.tagName === "TEXTAREA" || el.getAttribute("contenteditable") === "true") && prompt) {
      autofilledEssayCache.set(el, { prompt: prompt.trim(), filledValue: value });
    }
    return { success };
  }

  function captureEditedEssays() {
    const captured = [];
    const seenPrompts = new Set();
    for (const el of deepQueryAll(FIELD_SELECTOR)) {
      if (!isFillableField(el) || !isVisible(el)) continue;
      const isContentEditable =
        el.getAttribute("contenteditable") === "true" ||
        (el.getAttribute("role") === "textbox" && el.getAttribute("aria-multiline") === "true");
      if (el.tagName !== "TEXTAREA" && !isContentEditable) continue;

      const prompt = getFieldPrompt(el).trim();
      const current = readValue(el).trim();
      if (!prompt || current.length < 15) continue;

      const tracked = autofilledEssayCache.get(el);
      const wasEditedOrNew = !tracked || tracked.filledValue.trim() !== current;
      const key = prompt.toLowerCase();
      if (wasEditedOrNew && !seenPrompts.has(key)) {
        seenPrompts.add(key);
        captured.push({ question: prompt, answer: current });
      }
    }
    return captured.slice(0, 10);
  }

  // 10. Monitor Form & SPA Application Submissions
  let _lastSubmitSignalAt = 0;

  function dispatchSubmissionDetected() {
    const now = Date.now();
    if (now - _lastSubmitSignalAt < 1500) return;
    _lastSubmitSignalAt = now;
    const learned = captureEditedEssays();
    if (learned.length > 0) {
      chrome.runtime.sendMessage({ type: "LEARNED_ANSWERS_CAPTURED", answers: learned });
    }
    chrome.runtime.sendMessage({ type: "APPLICATION_SUBMIT_DETECTED" });
  }

  document.addEventListener("submit", function (e) {
    const form = e.target;
    if (!form) return;
    const role = (form.getAttribute && form.getAttribute("role")) || "";
    if (role === "search") return;

    const actionables = deepQueryAllWithin(form, FIELD_SELECTOR).filter((el) => isFillableField(el));
    const hasEssay = actionables.some(
      (el) =>
        (el.tagName === "TEXTAREA" || el.getAttribute("contenteditable") === "true") &&
        readValue(el).length >= 15
    );
    if (actionables.length >= 2 || hasEssay) {
      dispatchSubmissionDetected();
    }
  }, true);

  const SUBMIT_BUTTON_RE = /^(?:submit(?:\s+(?:my|your))?(?:\s+application)?|apply(?:\s+now)?|confirm\s*(?:&|and)?\s*apply|save\s*(?:&|and)?\s*apply|finish(?:\s+application)?|send\s+application|complete\s+application)$/i;

  document.addEventListener("click", function (e) {
    const rawTarget = e.target;
    if (!rawTarget || !rawTarget.closest) return;
    const btn = rawTarget.closest("button, [role='button'], input[type='submit']");
    if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
    if (btn.closest("nav, header, [role='search']")) return;

    const label = (btn.tagName === "INPUT" ? btn.value : (btn.innerText || btn.textContent || ""))
      .replace(/\s+/g, " ")
      .trim();
    if (!label || label.length > 45 || !SUBMIT_BUTTON_RE.test(label)) return;

    // For native <button type="submit"> inside a form, wait for the synchronous submit listener first.
    const form = btn.closest("form");
    const btnType = (btn.getAttribute("type") || "").toLowerCase();
    if (form && (btnType === "submit" || (btn.tagName === "BUTTON" && !btnType))) {
      return;
    }

    const scope = btn.closest("[role='dialog']") || form || document.body;
    const hasFilledField = deepQueryAllWithin(scope, FIELD_SELECTOR).some(
      (el) => isFillableField(el) && isVisible(el) && readValue(el).length > 0
    );
    if (hasFilledField) {
      dispatchSubmissionDetected();
    }
  }, true);

  // 11. Cross-frame API used by the background aggregator
  window.__applyrecall = {
    job: extractJobContext,
    inspect: inspectPageFormFields,
    fill: (payload) => executeAutofill(payload || {}),
    fillSingle: (payload) => fillSingleField(payload || {}),
    captureEssays: captureEditedEssays,
  };

  // 12. Chrome Runtime Message Listener (single-frame fallback / manual actions)
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || !request.action) return false;

    if (request.action === "GET_JOB_CONTEXT") {
      sendResponse({ job: extractJobContext() });
      return false;
    }

    if (request.action === "INSPECT_FORM") {
      const inspected = inspectPageFormFields();
      sendResponse({ fields: inspected.fields, essayFields: inspected.essayFields, count: inspected.fields.length });
      return false;
    }

    if (request.action === "EXECUTE_AUTOFILL") {
      executeAutofill(request)
        .then(sendResponse)
        .catch((error) => sendResponse({
          filledCount: 0,
          skippedCount: 0,
          filledDetails: [],
          skippedDetails: [],
          error: String(error),
        }));
      return true;
    }

    if (request.action === "FILL_SINGLE_FIELD") {
      fillSingleField(request)
        .then(sendResponse)
        .catch(() => sendResponse({ success: false }));
      return true;
    }

    return false;
  });
})();
