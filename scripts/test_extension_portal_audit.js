// Automated DOM audit suite for Indian job portals (Internshala, Unstop, Superset).
// Executes the real extension/content.js inside a lightweight DOM VM to verify:
// 1. Live company/role/platform detection without stale SSR or portal-brand leakage
// 2. Prompt resolution for Internshala assessments, Angular Material (<mat-form-field>), and MUI (<MuiFormControl-root>)
// 3. Indian field rules (Current Location, WhatsApp, Institute Name, Department/Branch, Passout Year, CGPA guard)
// 4. MUI/Angular custom combobox filling, aria-hidden modal isolation, and navbar search exclusion
// 5. Form (<form> submit) and SPA (<button type="button"> click) submission detection
//
// Run with: node scripts/test_extension_portal_audit.js

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CONTENT_JS_PATH = path.join(__dirname, "..", "extension", "content.js");
const CONTENT_JS_SRC = fs.readFileSync(CONTENT_JS_PATH, "utf8");

function splitWhitespaceOutsideBrackets(str) {
  const parts = [];
  let cur = "";
  let inBracket = 0;
  let quote = null;
  for (const ch of str.trim()) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "[") inBracket += 1;
    else if (ch === "]" && inBracket > 0) inBracket -= 1;
    if (/\s/.test(ch) && inBracket === 0) {
      if (cur) {
        parts.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  sel = sel.trim();
  if (!sel) return false;
  if (sel === "*") return true;

  // Handle ancestor chains (e.g., "main h1", "[role='dialog'] h2", ".cptn span a")
  const parts = splitWhitespaceOutsideBrackets(sel);
  if (parts.length > 1) {
    const tail = parts[parts.length - 1];
    if (!matchesSimpleSelector(el, tail)) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      const part = parts[i];
      if (part === ">") continue;
      let found = null;
      while (cur) {
        if (matchesSimpleSelector(cur, part)) {
          found = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!found) return false;
      cur = found.parentElement;
    }
    return true;
  }

  // Extract compound tokens: tag, #id, .class, [attr...]
  let rest = sel;
  const attrMatches = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrMatches.push(inner.trim());
    return "";
  });
  const classMatches = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_, cls) => {
    classMatches.push(cls);
    return "";
  });
  let idMatch = null;
  rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_, id) => {
    idMatch = id;
    return "";
  });
  const tag = rest.trim().toUpperCase();

  if (tag && el.tagName !== tag) return false;
  if (idMatch && el.id !== idMatch) return false;
  for (const cls of classMatches) {
    if (!el.classList.includes(cls)) return false;
  }
  for (const rawAttr of attrMatches) {
    // Support [attr], [attr='val'], [attr*='val'], [attr*='val' i]
    const m = rawAttr.match(/^([a-zA-Z0-9_-]+)\s*(?:(\*=|=)\s*["']?([^"']+?)["']?(?:\s+(i))?)?$/);
    if (!m) return false;
    const [, attrName, op, expectedRaw, caseFlag] = m;
    const actual = el.getAttribute(attrName);
    if (actual === null || actual === undefined) return false;
    if (!op) continue;
    const a = caseFlag ? String(actual).toLowerCase() : String(actual);
    const b = caseFlag ? String(expectedRaw).toLowerCase() : String(expectedRaw);
    if (op === "=" && a !== b) return false;
    if (op === "*=" && !a.includes(b)) return false;
  }
  return true;
}

function splitSelectorList(selectorList) {
  const out = [];
  let cur = "";
  let inBracket = 0;
  let quote = null;
  for (const ch of selectorList) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "[") inBracket += 1;
    else if (ch === "]" && inBracket > 0) inBracket -= 1;
    if (ch === "," && inBracket === 0) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

class MockElement {
  constructor(tagName, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this._attrs = {};
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this._listeners = {};
    this._value = "";
    this._text = "";
    this.options = [];
    this.selectedIndex = -1;
    this.disabled = false;
    this.hidden = false;
    this.checked = false;

    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") {
        this._text = String(v);
      } else if (k === "value") {
        this._value = String(v);
        this._attrs.value = String(v);
      } else if (k === "hidden") {
        this.hidden = Boolean(v);
      } else if (k === "disabled") {
        this.disabled = Boolean(v);
      } else {
        this._attrs[k.toLowerCase()] = String(v);
      }
    }
    children.forEach((c) => this.appendChild(c));
  }

  get id() { return this._attrs.id || ""; }
  set id(v) { this._attrs.id = String(v); }
  get name() { return this._attrs.name || ""; }
  set name(v) { this._attrs.name = String(v); }
  get type() { return this._attrs.type || (this.tagName === "TEXTAREA" ? "textarea" : ""); }
  set type(v) { this._attrs.type = String(v); }
  get placeholder() { return this._attrs.placeholder || ""; }
  get content() { return this._attrs.content || ""; }
  get className() { return this._attrs.class || ""; }
  get classList() { return (this._attrs.class || "").split(/\s+/).filter(Boolean); }
  get rows() { return this._attrs.rows ? Number(this._attrs.rows) : 0; }
  get value() {
    if (this.tagName === "SELECT" && this.selectedIndex >= 0 && this.options[this.selectedIndex]) {
      return this.options[this.selectedIndex].value;
    }
    return this._value;
  }
  set value(v) { this._value = String(v); }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return [this._text, ...this.children.map((c) => c.textContent)].filter(Boolean).join(" ");
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }

  get nextElementSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentElement.children.length
      ? this.parentElement.children[idx + 1]
      : null;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    if (this.tagName === "SELECT" && child.tagName === "OPTION") {
      this.options.push({
        text: child.textContent,
        value: child._attrs.value !== undefined ? child._attrs.value : child.textContent,
      });
    }
    return child;
  }

  getAttribute(k) { return this._attrs[String(k).toLowerCase()] ?? null; }
  setAttribute(k, v) { this._attrs[String(k).toLowerCase()] = String(v); }
  getRootNode() { return this._ownerDoc; }
  focus() {}
  getBoundingClientRect() { return { width: 200, height: 32, top: 0, left: 0 }; }
  getClientRects() {
    if (this.hidden || this.style.display === "none" || this.style.visibility === "hidden") return [];
    return [{ width: 200, height: 32 }];
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  compareDocumentPosition(other) {
    if (this === other) return 0;
    const all = this._ownerDoc ? this._ownerDoc._all() : [];
    const ia = all.indexOf(this);
    const ib = all.indexOf(other);
    return ia < ib ? 4 : 2;
  }
  matches(selectorList) {
    return splitSelectorList(selectorList).some((s) => matchesSimpleSelector(this, s));
  }
  closest(selectorList) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selectorList) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selectorList)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
  addEventListener(type, fn) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(fn);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    if (this._listeners[ev.type]) {
      this._listeners[ev.type].forEach((fn) => fn(ev));
    }
    if (ev.bubbles && this.parentElement) {
      this.parentElement.dispatchEvent(ev);
    } else if (ev.bubbles && this._ownerDoc) {
      this._ownerDoc.dispatchEvent(ev);
    }
  }
}

function el(tag, attrs, children) {
  return new MockElement(tag, attrs, children);
}

function createHarness({ url, title, meta = [], bodyChildren = [] }) {
  const parsedUrl = new URL(url);
  const headChildren = meta.map((m) => el("meta", m));
  const head = el("head", {}, headChildren);
  const body = el("body", {}, bodyChildren);
  const htmlRoot = el("html", {}, [head, body]);

  const docListeners = {};
  const sentMessages = [];

  const doc = {
    nodeType: 9,
    title,
    body,
    head,
    documentElement: htmlRoot,
    _all() {
      const list = [];
      const walk = (n) => {
        list.push(n);
        n.children.forEach(walk);
      };
      walk(htmlRoot);
      return list;
    },
    querySelectorAll(sel) {
      return htmlRoot.querySelectorAll(sel);
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    dispatchEvent(ev) {
      if (docListeners[ev.type]) {
        docListeners[ev.type].forEach((fn) => fn(ev));
      }
    },
  };

  for (const node of doc._all()) {
    node._ownerDoc = doc;
  }

  class SyntheticEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.bubbles = !!opts.bubbles;
      this.cancelable = !!opts.cancelable;
      this.key = opts.key || "";
      this.target = opts.target || null;
    }
  }

  const sandbox = {
    window: null,
    document: doc,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_PRECEDING: 2 },
    CSS: { escape: (s) => s },
    Event: SyntheticEvent,
    MouseEvent: SyntheticEvent,
    PointerEvent: SyntheticEvent,
    KeyboardEvent: SyntheticEvent,
    getComputedStyle: (node) => ({
      visibility: node.style.visibility || "visible",
      display: node.style.display || "block",
    }),
    chrome: {
      runtime: {
        onMessage: { addListener() {} },
        sendMessage(msg) {
          sentMessages.push(msg);
        },
      },
    },
    console: { log() {}, error: console.error, warn: console.warn },
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.window.location = {
    href: url,
    hostname: parsedUrl.hostname,
    pathname: parsedUrl.pathname,
  };
  sandbox.window.top = sandbox;
  sandbox.window.HTMLInputElement = function () {};
  sandbox.window.HTMLTextAreaElement = function () {};

  vm.runInNewContext(CONTENT_JS_SRC, sandbox);
  return { api: sandbox.__applyrecall, doc, body, sentMessages, Event: SyntheticEvent };
}

const SAMPLE_PROFILE = {
  full_name: "Ananya Verma",
  first_name: "Ananya",
  last_name: "Verma",
  email: "ananya.verma@iitk.ac.in",
  phone: "+91 9876543210",
  city: "Bengaluru",
  country: "India",
  college: "IIT Kanpur",
  degree: "B.Tech",
  branch: "Computer Science",
  graduation_year: "2026",
  linkedin_url: "https://linkedin.com/in/ananya-verma",
  github_url: "https://github.com/ananyaverma",
  portfolio_url: "https://ananya.dev",
};

async function runTests() {
  // 1. Internshala: navbar search exclusion, employer extraction, assessment prompt & 1-essay submit
  {
    const navSearch = el("input", { type: "search", placeholder: "Search internships in India", name: "search" });
    const whyTextarea = el("textarea", { name: "question_1", rows: "4" });
    const locInput = el("input", { type: "text", name: "location_input", placeholder: "Enter your current location" });
    const waInput = el("input", { type: "text", name: "whatsapp", "aria-label": "WhatsApp Number" });
    const submitBtn = el("button", { type: "submit", text: "Submit application" });
    const form = el("form", { id: "internshala-form" }, [
      el("div", { class: "assessment_question" }, [
        el("div", { class: "question_heading", text: "Why should you be hired for this role?" }),
        el("div", { class: "textarea_container" }, [whyTextarea]),
      ]),
      el("div", { class: "form-group" }, [
        el("label", { for: "loc_in", text: "Current Location" }),
        locInput,
      ]),
      el("div", { class: "form-group" }, [waInput]),
      submitBtn,
    ]);

    const { api, doc, sentMessages, Event } = createHarness({
      url: "https://internshala.com/internship/detail/backend-developer-internship-in-bangalore-at-razorpay172345",
      title: "Internshala | Application",
      bodyChildren: [
        el("header", {}, [el("nav", {}, [navSearch])]),
        el("div", { class: "profile" }, [
          el("div", { class: "heading_4_5", text: "Backend Developer Intern" }),
          el("div", { class: "company_name" }, [el("a", { href: "/company/razorpay", text: "Razorpay" })]),
        ]),
        form,
      ],
    });

    const job = api.job();
    assert.strictEqual(job.ats_platform, "Internshala");
    assert.strictEqual(job.company, "Razorpay");
    assert.strictEqual(job.position, "Backend Developer Intern");

    const inspected = api.inspect();
    assert.ok(!inspected.fields.some((f) => f.name === "search"), "Navbar search input must be excluded");
    assert.strictEqual(inspected.essayFields.length, 1);
    assert.strictEqual(inspected.essayFields[0].prompt, "Why should you be hired for this role?");

    const res = await api.fill({
      profile: SAMPLE_PROFILE,
      matchedAnswers: [
        {
          prompt: "Why should you be hired for this role?",
          questionTitle: "Why should you be hired?",
          answerText: "I built high-throughput FastAPI services at my previous internship and enjoy shipping clean backend code.",
        },
      ],
    });
    assert.strictEqual(res.filledCount, 3);
    assert.strictEqual(locInput.value, "Bengaluru");
    assert.strictEqual(waInput.value, "+91 9876543210");
    assert.ok(whyTextarea.value.includes("FastAPI"));
    assert.strictEqual(navSearch.value, "");

    // Simulate user editing the essay & submitting single-essay Internshala form
    whyTextarea.value = "I built FastAPI APIs handling 10k req/min and love Razorpay's developer products.";
    doc.dispatchEvent(new Event("submit", { target: form }));
    assert.ok(sentMessages.some((m) => m.type === "APPLICATION_SUBMIT_DETECTED"));
    assert.ok(sentMessages.some((m) => m.type === "LEARNED_ANSWERS_CAPTURED"));
    console.log("PASS Scenario 1: Internshala portal + assessment + submit");
  }

  // 2. Unstop: stale SSR og:title ignored in favor of live DOM + Angular Material <mat-form-field>/<mat-select> + SPA button click
  {
    const instInput = el("input", { type: "text" });
    const courseInput = el("input", { type: "text" });
    const yearSelectTrigger = el("mat-select", { role: "combobox", "aria-haspopup": "listbox", "aria-expanded": "false" });
    const opt2025 = el("mat-option", { role: "option", value: "2025", text: "2025" });
    const opt2026 = el("mat-option", { role: "option", value: "2026", text: "2026" });
    const overlayListbox = el("div", { class: "cdk-overlay-container", style: "display: none" }, [
      el("div", { role: "listbox" }, [opt2025, opt2026]),
    ]);
    // Wire Angular Material menu open & select behavior
    overlayListbox.style.display = "none";
    yearSelectTrigger.addEventListener("click", () => {
      overlayListbox.style.display = "block";
      yearSelectTrigger.setAttribute("aria-expanded", "true");
    });
    opt2026.addEventListener("click", () => {
      yearSelectTrigger.textContent = "2026";
      yearSelectTrigger.setAttribute("aria-expanded", "false");
      overlayListbox.style.display = "none";
    });
    const applyBtn = el("button", { type: "button", text: "Submit Application" });

    const { api, sentMessages, Event } = createHarness({
      url: "https://unstop.com/jobs/software-engineer-intern-swiggy-998877",
      title: "Old Hackathon at OldCorp // Unstop",
      meta: [{ property: "og:title", content: "Old Hackathon at OldCorp // Unstop" }],
      bodyChildren: [
        el("main", {}, [
          el("div", { class: "cptn" }, [
            el("h1", { text: "Software Engineer Intern" }),
            el("a", { href: "/c/swiggy", text: "Swiggy" }),
          ]),
          el("form", {}, [
            el("mat-form-field", {}, [el("mat-label", { text: "Institute Name" }), instInput]),
            el("mat-form-field", {}, [el("mat-label", { text: "Course / Degree" }), courseInput]),
            el("mat-form-field", {}, [el("mat-label", { text: "Passout Year" }), yearSelectTrigger]),
            applyBtn,
          ]),
        ]),
        overlayListbox,
      ],
    });

    const job = api.job();
    assert.strictEqual(job.ats_platform, "Unstop");
    assert.strictEqual(job.company, "Swiggy");
    assert.strictEqual(job.position, "Software Engineer Intern");

    const res = await api.fill({ profile: SAMPLE_PROFILE });
    assert.strictEqual(instInput.value, "IIT Kanpur");
    assert.strictEqual(courseInput.value, "B.Tech");
    assert.strictEqual(yearSelectTrigger.textContent, "2026");
    assert.strictEqual(res.filledCount, 3);

    // Non-submit SPA button click should emit APPLICATION_SUBMIT_DETECTED
    applyBtn.dispatchEvent(new Event("click", { bubbles: true, target: applyBtn }));
    assert.ok(sentMessages.some((m) => m.type === "APPLICATION_SUBMIT_DETECTED"));
    console.log("PASS Scenario 2: Unstop Angular SPA + mat-select + SPA click submit");
  }

  // 3. Superset: React/MUI dialog isolation + MUI <div role="button" aria-haspopup="listbox"> + CGPA guard
  {
    const hiddenBgInput = el("input", { type: "text", name: "city", placeholder: "Search City" });
    const muiNativeShadow = el("input", { class: "MuiSelect-nativeInput", "aria-hidden": "true" });
    const deptTrigger = el("div", { role: "button", "aria-haspopup": "listbox", "aria-expanded": "false", id: "mui-component-select-department" });
    const cgpaInput = el("input", { type: "text", name: "cgpa_marks", placeholder: "10th Passing Percentage / CGPA" });
    const batchInput = el("input", { type: "text", name: "batch_yr" });
    const cseOpt = el("li", { role: "option", class: "MuiMenuItem-root", "data-value": "cse", text: "Computer Science" });
    const eceOpt = el("li", { role: "option", class: "MuiMenuItem-root", "data-value": "ece", text: "Electronics" });
    const popover = el("div", { class: "MuiPopover-root", style: "display: none" }, [
      el("ul", { role: "listbox" }, [cseOpt, eceOpt]),
    ]);
    deptTrigger.addEventListener("click", () => {
      popover.style.display = "block";
      deptTrigger.setAttribute("aria-expanded", "true");
    });
    cseOpt.addEventListener("click", () => {
      deptTrigger.textContent = "Computer Science";
      deptTrigger.setAttribute("aria-expanded", "false");
      popover.style.display = "none";
    });

    const { api } = createHarness({
      url: "https://app.joinsuperset.com/students/job-profiles/profile-123",
      title: "Superset",
      bodyChildren: [
        // Company header lives inside aria-hidden #root while dialog modal is open
        el("div", { id: "root", "aria-hidden": "true" }, [
          el("span", { "data-testid": "company-name", text: "Atlassian" }),
          hiddenBgInput,
        ]),
        el("div", { role: "dialog" }, [
          el("h2", { text: "Systems Engineer - University Grad" }),
          el("div", { class: "MuiFormControl-root" }, [
            el("label", { class: "MuiInputLabel-root", text: "Department" }),
            el("div", { class: "MuiInputBase-root" }, [deptTrigger, muiNativeShadow]),
          ]),
          el("div", { class: "MuiFormControl-root" }, [
            el("label", { class: "MuiInputLabel-root", text: "10th Passing Percentage / CGPA" }),
            el("div", { class: "MuiInputBase-root" }, [cgpaInput]),
          ]),
          el("div", { class: "MuiFormControl-root" }, [
            el("label", { class: "MuiInputLabel-root", text: "Batch / Passing Year" }),
            el("div", { class: "MuiInputBase-root" }, [batchInput]),
          ]),
        ]),
        popover,
      ],
    });

    const job = api.job();
    assert.strictEqual(job.ats_platform, "Superset");
    assert.strictEqual(job.company, "Atlassian");
    assert.strictEqual(job.position, "Systems Engineer - University Grad");

    const inspected = api.inspect();
    assert.strictEqual(inspected.fields.length, 3, "Hidden bg input and native shadow input must be excluded");

    const res = await api.fill({ profile: SAMPLE_PROFILE });
    assert.strictEqual(hiddenBgInput.value, "");
    assert.strictEqual(muiNativeShadow.value, "");
    assert.strictEqual(deptTrigger.textContent, "Computer Science");
    assert.strictEqual(cgpaInput.value, "", "CGPA/Percentage field must never be filled with Graduation Year");
    assert.strictEqual(batchInput.value, "2026");
    assert.strictEqual(res.filledCount, 2);
    console.log("PASS Scenario 3: Superset MUI dialog + portal listbox + CGPA safety guard");
  }

  // 4. Portal list/home feed never invents "Joinsuperset" as an employer company
  {
    const { api } = createHarness({
      url: "https://app.joinsuperset.com/students/home",
      title: "Superset",
      bodyChildren: [el("main", {}, [el("h1", { text: "Job Profiles" })])],
    });
    const job = api.job();
    assert.strictEqual(job.ats_platform, "Superset");
    assert.strictEqual(job.company, "");
    console.log("PASS Scenario 4: Portal feed page does not invent Superset as company");
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
