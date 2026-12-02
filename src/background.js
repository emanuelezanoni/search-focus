// Event page: reacts to the keyboard command or the toolbar button, injects the
// finder into the active tab (activeTab grant), and runs it.
const api = globalThis.browser ?? globalThis.chrome;

const FAILURE_BADGE_MS = 1500;

async function loadRules() {
  const { rules = "" } = await api.storage.local.get("rules");
  return rules;
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function flashBadge(tabId, text) {
  try {
    await api.action.setBadgeBackgroundColor({ tabId, color: "#d93025" });
    await api.action.setBadgeText({ tabId, text });
    setTimeout(() => api.action.setBadgeText({ tabId, text: "" }).catch(() => {}), FAILURE_BADGE_MS);
  } catch (_) {
    // Tab may be gone already; nothing useful to report.
  }
}

async function focusSearch(tab) {
  tab = tab ?? (await activeTab());
  if (!tab || tab.id == null) return;
  try {
    const rules = await loadRules();
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/rules.js", "src/finder.js"]
    });
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: (rulesText) => globalThis.__searchFocus.run(rulesText),
      args: [rules]
    });
  } catch (error) {
    // Privileged pages (about:, addons.mozilla.org, reader/PDF views) refuse injection.
    console.debug("Search Focus: injection failed", error);
    await flashBadge(tab.id, "✕");
  }
}

api.commands.onCommand.addListener((command, tab) => {
  if (command === "focus-search") focusSearch(tab);
});

api.action.onClicked.addListener((tab) => focusSearch(tab));
