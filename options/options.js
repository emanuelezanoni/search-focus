const api = globalThis.browser ?? globalThis.chrome;
const { parseRules } = globalThis.__searchFocusRules;

const rulesBox = document.getElementById("rules");
const saveButton = document.getElementById("save");
const statusEl = document.getElementById("status");
const errorsEl = document.getElementById("errors");

function isValidSelector(selector) {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch (_) {
    return false;
  }
}

function validate(text) {
  const { rules, errors } = parseRules(text);
  for (const rule of rules) {
    for (const selector of [rule.open, rule.input]) {
      if (selector && !isValidSelector(selector)) {
        errors.push({ line: rule.line, message: `invalid CSS selector: ${selector}` });
      }
    }
  }
  return errors.sort((a, b) => a.line - b.line);
}

function showErrors(errors) {
  errorsEl.replaceChildren(...errors.map(({ line, message }) => {
    const item = document.createElement("li");
    item.textContent = `Line ${line}: ${message}`;
    return item;
  }));
}

async function load() {
  const { rules = "" } = await api.storage.local.get("rules");
  rulesBox.value = rules;
}

async function save() {
  const errors = validate(rulesBox.value);
  showErrors(errors);
  if (errors.length) {
    statusEl.textContent = "Not saved: fix the lines above.";
    return;
  }
  await api.storage.local.set({ rules: rulesBox.value });
  statusEl.textContent = "Saved.";
  setTimeout(() => { statusEl.textContent = ""; }, 1500);
}

saveButton.addEventListener("click", save);
rulesBox.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "s") {
    event.preventDefault();
    save();
  }
});

load();
