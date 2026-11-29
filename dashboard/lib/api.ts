// ApplyRecall Dashboard API Client
// Supports Supabase JWT or secure device tokens; respects environment configuration.

// Badge counts live in the sidebar; any outreach/reminder mutation tells it to refill.
export const COUNTS_CHANGED_EVENT = 'applyrecall:counts-changed';
export const USAGE_CHANGED_EVENT = 'applyrecall:usage-changed';
export const UPGRADE_REQUIRED_EVENT = 'applyrecall:upgrade-required';
export const OPEN_UPGRADE_EVENT = 'applyrecall:open-upgrade';

function notifyCountsChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(COUNTS_CHANGED_EVENT));
  }
}

function notifyUsageChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(USAGE_CHANGED_EVENT));
  }
}

export function openUpgradeModal(message?: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_UPGRADE_EVENT, { detail: { message } }));
  }
}

const API_BASE = typeof window !== 'undefined'
  ? (process.env.NEXT_PUBLIC_API_URL || '/api')
  : (process.env.BACKEND_INTERNAL_URL || 'https://applyrecall.onrender.com/api');

// Query strings must never carry the string "undefined" — the backend would filter on it and return nothing.
function buildQuery(params?: Record<string, string | undefined | null>): string {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : '';
}

function getAuthHeader(): Record<string, string> {
  if (typeof window !== 'undefined') {
    // Check localStorage for authenticated user token or device token
    const token = localStorage.getItem('applyrecall_token');
    if (token) {
      if (token.startsWith('eyJ')) {
        // Supabase JWT
        return { 'Authorization': `Bearer ${token}` };
      }
      // Opaque device token
      return { 'X-Device-Token': token };
    }
  }

  // Development mode fallback only when explicitly not in production
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction && process.env.NEXT_PUBLIC_DEV_USER_ID) {
    return { 'Authorization': `Bearer ${process.env.NEXT_PUBLIC_DEV_USER_ID}` };
  }

  return {};
}

function friendlyHttpError(status: number, detail?: unknown): string {
  if (typeof detail === 'string' && detail.trim() && status < 500) {
    return detail;
  }
  switch (status) {
    case 400:
      return 'Please check your input and try again.';
    case 401:
      return 'Your session expired. Please sign in again.';
    case 403:
      return "You don't have permission to perform that action.";
    case 404:
      return "We couldn't find what you were looking for.";
    case 429:
      return 'Too many requests right now. Please wait a moment and try again.';
    default:
      return status >= 500
        ? 'Something went wrong on our end. Please try again in a moment.'
        : 'Unable to complete that request. Please try again.';
  }
}

async function fetcher<T>(url: string, options: RequestInit = {}): Promise<T> {
  // Let the browser set the multipart boundary for FormData uploads.
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...getAuthHeader(),
    ...(options.headers as Record<string, string> || {})
  };

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${url}`, {
      ...options,
      headers
    });
  } catch {
    throw new Error('Could not connect to ApplyRecall. Check your internet connection and try again.');
  }

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      localStorage.removeItem('applyrecall_token');
      if (!window.location.pathname.startsWith('/login') && !window.location.pathname.startsWith('/signup')) {
        window.location.href = '/login';
      }
    }
    const errorBody = await response.json().catch(() => ({}));
    const friendlyMsg = friendlyHttpError(response.status, errorBody.detail);
    if (response.status === 402 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(UPGRADE_REQUIRED_EVENT, { detail: { message: friendlyMsg } })
      );
      notifyUsageChanged();
    }
    throw new Error(friendlyMsg);
  }

  if (
    typeof window !== 'undefined' &&
    options.method === 'POST' &&
    /(\/fit-check|\/prep|\/answers\/tailor|\/outreach\/(preview|[^/]+\/draft)|\/profile\/resume-autofill|\/billing\/request-pass)/.test(
      url
    )
  ) {
    notifyUsageChanged();
  }

  return response.json();
}

// Dashboard
export const api = {
  getSummary: () => fetcher<any>('/dashboard/summary'),
  getActivity: () => fetcher<any[]>('/dashboard/activity'),

  // Applications
  getApplications: (params?: { search?: string; status?: string; source?: string; sort?: string }) =>
    fetcher<any[]>(`/applications${buildQuery(params)}`),
  getApplication: (id: string) => fetcher<any>(`/applications/${id}`),
  createApplication: (data: any) => fetcher<any>('/applications', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  updateApplication: (id: string, data: any) => fetcher<any>(`/applications/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  }),
  deleteApplication: (id: string) => fetcher<any>(`/applications/${id}`, {
    method: 'DELETE'
  }),
  confirmApplied: (id: string, createReminder = true, reminderDays = 7) => fetcher<any>(`/applications/${id}/confirm-applied`, {
    method: 'POST',
    body: JSON.stringify({ create_reminder: createReminder, reminder_days: reminderDays })
  }),
  recordApplicationAnswer: (id: string, data: { source_answer_id?: string; question: string; answer: string; field_name?: string }) =>
    fetcher<any>(`/applications/${id}/answers`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  getFollowUpDraft: (id: string, data?: { hr_email?: string; recipient_name?: string; notes?: string }) =>
    fetcher<any>(`/applications/${id}/followup-draft`, {
      method: 'POST',
      body: JSON.stringify(data || {})
    }),
  fitCheck: (data: { company: string; position?: string; job_description?: string; location?: string }) =>
    fetcher<any>('/applications/fit-check', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  getInterviewPrep: (appId: string, sendTelegram = false) =>
    fetcher<any>(`/applications/${appId}/prep${sendTelegram ? '?send_telegram=true' : ''}`, {
      method: 'POST'
    }),

  // Answers
  getAnswers: (params?: { scope?: string; search?: string; company?: string }) =>
    fetcher<any[]>(`/answers${buildQuery(params)}`),
  createAnswer: (data: any) => fetcher<any>('/answers', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  updateAnswer: (id: string, data: any) => fetcher<any>(`/answers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  }),
  deleteAnswer: (id: string) => fetcher<any>(`/answers/${id}`, {
    method: 'DELETE'
  }),

  // Profile
  getProfile: () => fetcher<any>('/profile'),
  updateProfile: (data: any) => fetcher<any>('/profile', {
    method: 'PATCH',
    body: JSON.stringify(data)
  }),
  addExperience: (data: any) => fetcher<any>('/profile/experiences', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  deleteExperience: (id: string) => fetcher<any>(`/profile/experiences/${id}`, {
    method: 'DELETE'
  }),
  addProject: (data: any) => fetcher<any>('/profile/projects', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  deleteProject: (id: string) => fetcher<any>(`/profile/projects/${id}`, {
    method: 'DELETE'
  }),
  autofillResume: (formData: FormData) => fetcher<any>('/profile/resume-autofill', {
    method: 'POST',
    body: formData
  }),
  onboardResume: (data: any) => fetcher<any>('/profile/resume-onboard', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  exportData: () => fetcher<any>('/profile/export'),

  // Reminders
  getReminders: (params?: { status?: string; tab?: string }) =>
    fetcher<any[]>(`/reminders${buildQuery(params)}`),
  createReminder: (data: any) => fetcher<any>('/reminders', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  updateReminder: (id: string, data: any) => fetcher<any>(`/reminders/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  }).then((res) => {
    notifyCountsChanged();
    return res;
  }),
  snoozeReminder: (id: string, days = 1) => fetcher<any>(`/reminders/${id}/snooze?days=${days}`, {
    method: 'POST'
  }).then((res) => {
    notifyCountsChanged();
    return res;
  }),
  deleteReminder: (id: string) => fetcher<any>(`/reminders/${id}`, {
    method: 'DELETE'
  }).then((res) => {
    notifyCountsChanged();
    return res;
  }),
  checkRemindersNow: () => fetcher<any>('/reminders/check-now', {
    method: 'POST'
  }).then((res) => {
    notifyCountsChanged();
    return res;
  }),

  // Contacts (people you can reach at a company)
  getContacts: (params?: { company?: string }) =>
    fetcher<any[]>(`/contacts${buildQuery(params)}`),
  createContact: (data: any) => fetcher<any>('/contacts', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  updateContact: (id: string, data: any) => fetcher<any>(`/contacts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  }),
  moveContact: (id: string, data: { company: string }) => fetcher<any>(`/contacts/${id}/move`, {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  deleteContact: (id: string) => fetcher<any>(`/contacts/${id}`, {
    method: 'DELETE'
  }),
  extractContacts: (data: { company: string; application_id?: string; contacts: any[] }) =>
    fetcher<any[]>('/contacts/extract', {
      method: 'POST',
      body: JSON.stringify(data)
    }),

  // Follow-up Autopilot
  getOutreach: (params?: { status?: string }) =>
    fetcher<any[]>(`/outreach${buildQuery(params)}`),
  getOutreachStep: (id: string) => fetcher<any>(`/outreach/${id}`),
  planOutreach: (applicationId: string, opts?: { replace?: boolean; firstDays?: number }) => {
    const query = new URLSearchParams({
      replace: String(!!opts?.replace),
      ...(opts?.firstDays ? { first_days: String(opts.firstDays) } : {})
    }).toString();
    return fetcher<any[]>(`/outreach/plan/${applicationId}?${query}`, { method: 'POST' });
  },
  getOutreachDraft: (id: string, regenerate = false) =>
    fetcher<any>(`/outreach/${id}/draft?regenerate=${regenerate}`, { method: 'POST' }),
  updateOutreachDraft: (id: string, data: { subject?: string; body?: string }) =>
    fetcher<any>(`/outreach/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    }),
  markOutreachSent: (id: string) =>
    fetcher<any>(`/outreach/${id}/sent`, { method: 'POST' }).then((res) => {
      notifyCountsChanged();
      return res;
    }),
  skipOutreach: (id: string) =>
    fetcher<any>(`/outreach/${id}/skip`, { method: 'POST' }).then((res) => {
      notifyCountsChanged();
      return res;
    }),
  snoozeOutreach: (id: string, days = 3) =>
    fetcher<any>(`/outreach/${id}/snooze?days=${days}`, { method: 'POST' }).then((res) => {
      notifyCountsChanged();
      return res;
    }),
  previewOutreachDraft: (data: { application_id: string; kind?: string; contact_id?: string; notes?: string }) =>
    fetcher<any>('/outreach/preview', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  saveOutreachContact: (data: { application_id: string; email: string; outreach_id?: string | null; name?: string; kind?: string }) =>
    fetcher<any>('/outreach/contact', {
      method: 'POST',
      body: JSON.stringify(data)
    }).then((res) => {
      notifyCountsChanged();
      return res;
    }),

  // Pairing & Auth
  generatePairingCode: (deviceType: 'extension' | 'telegram') => fetcher<any>('/auth/pair/generate', {
    method: 'POST',
    body: JSON.stringify({ device_type: deviceType })
  }),
  verifyPairingCode: (code: string, deviceType: 'extension' | 'telegram') => fetcher<any>('/auth/pair/verify', {
    method: 'POST',
    body: JSON.stringify({ code, device_type: deviceType })
  }),
  getConnectedDevices: () => fetcher<any[]>('/auth/devices'),
  revokeDevice: (id: string) => fetcher<any>(`/auth/devices/${id}`, {
    method: 'DELETE'
  }),

  // Telegram status
  getTelegramStatus: (refresh = false) =>
    fetcher<any>(`/telegram/status${refresh ? '?refresh=true' : ''}`),
  registerTelegramWebhook: () =>
    fetcher<any>('/telegram/register-webhook', { method: 'POST' }),

  // Billing & usage metering
  getBillingStatus: () => fetcher<any>('/billing/status'),
  requestPlacementPass: (data: {
    tier: 'micro_49' | 'season_149' | 'quarter_349';
    utr?: string;
    contact?: string;
  }) =>
    fetcher<any>('/billing/request-pass', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};
