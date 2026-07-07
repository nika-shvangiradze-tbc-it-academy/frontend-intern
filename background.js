const VIEWER_URL = chrome.runtime.getURL("viewer.html");
const EXTENSION_ID = chrome.runtime.id;

const PDF_REDIRECT_RULES = [
  {
    id: 1,
    priority: 1,
    action: {
      type: "redirect",
      redirect: {
        regexSubstitution: `${VIEWER_URL}?url=\\0`,
      },
    },
    condition: {
      regexFilter: "^(?i)https?://.+\\.pdf(\\?.*)?$",
      resourceTypes: ["main_frame"],
      excludedInitiatorDomains: [EXTENSION_ID],
    },
  },
  {
    id: 2,
    priority: 1,
    action: {
      type: "redirect",
      redirect: {
        regexSubstitution: `${VIEWER_URL}?url=\\0`,
      },
    },
    condition: {
      regexFilter: "^(?i)file://.+\\.pdf(\\?.*)?$",
      resourceTypes: ["main_frame"],
      excludedInitiatorDomains: [EXTENSION_ID],
    },
  },
];

async function registerPdfRedirectRules() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: PDF_REDIRECT_RULES.map((rule) => rule.id),
    addRules: PDF_REDIRECT_RULES,
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerPdfRedirectRules().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  registerPdfRedirectRules().catch(console.error);
});
