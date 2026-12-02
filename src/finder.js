// Injected on demand (activeTab) into the current page. Finds the most likely
// search box, focuses it, and cycles through candidates on repeated presses.
(() => {
  if (globalThis.__searchFocus) return;

  const KEYWORDS = /search|cerca|ricerca|suche|recherche|buscar|busca|pesquis|zoek|szukaj|hledat|sök|søg|haku|поиск|пошук|検索|搜索|搜尋|검색|find|query|lookup/i;
  const NEGATIVE = /newsletter|subscribe|e-?mail|password|login|log-in|sign-?in|sign-?up|username|comment|reply|message|chat|coupon|promo|captcha|zip|postal|phone|address|quantity|qty/i;
  const NAME_HINTS = new Set([
    "q", "query", "search", "s", "k", "keyword", "keywords", "search_query",
    "searchterm", "search_term", "searchtext", "search-text", "term", "terms",
    "w", "wd", "p", "text", "field-keywords", "search_api_fulltext"
  ]);
  const TEXT_TYPES = new Set(["", "text", "search"]);
  // Openers that would close, clear or submit something instead of opening search.
  const OPENER_NEGATIVE = /close|chiudi|schließen|fermer|cerrar|remove|rimuovi|clear|cancel|annulla|reset|submit|esegui|go\b|advanced|avanzat/i;
  const BAD_AUTOCOMPLETE = /email|username|current-password|new-password|name|tel|address|postal|cc-|one-time-code/i;
  const FIELD_SELECTOR = 'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="searchbox"], [role="combobox"]';
  const OPENER_SELECTOR = 'button, [role="button"], a, summary, label, [aria-label], [title], [data-testid]';
  const MIN_SCORE = 25;
  const OPEN_WAIT_MS = 1500;

  // ---- DOM helpers (open shadow roots included) ---------------------------

  function deepQueryAll(selector, root = document) {
    const out = [];
    const visit = (scope) => {
      for (const el of scope.querySelectorAll(selector)) out.push(el);
      for (const el of scope.querySelectorAll("*")) {
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    };
    visit(root);
    return out;
  }

  function deepQuery(selector) {
    return deepQueryAll(selector)[0] || null;
  }

  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  // closest() that also climbs out of shadow roots.
  function deepClosest(el, selector) {
    let node = el;
    while (node) {
      const hit = node.closest ? node.closest(selector) : null;
      if (hit) return hit;
      const root = node.getRootNode ? node.getRootNode() : null;
      node = root && root.host ? root.host : null;
    }
    return null;
  }

  function isVisible(el) {
    if (!el.isConnected) return false;
    if (typeof el.checkVisibility === "function" &&
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      return false;
    }
    // inert / aria-hidden subtrees are collapsed panels: the field exists but refuses focus.
    if (deepClosest(el, '[inert], [aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    // Off-canvas drawers park their inputs outside the viewport horizontally.
    return rect.right > 0 && rect.left < window.innerWidth;
  }

  function attrText(el) {
    const parts = [
      el.id, el.getAttribute("name"), el.getAttribute("placeholder"),
      el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("role"),
      el.getAttribute("data-testid"), el.getAttribute("enterkeyhint"),
      typeof el.className === "string" ? el.className : el.getAttribute("class")
    ];
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const label = el.getRootNode().getElementById?.(id) || document.getElementById(id);
        if (label) parts.push(label.textContent);
      }
    }
    if (el.labels) for (const label of el.labels) parts.push(label.textContent);
    return parts.filter(Boolean).join(" ").slice(0, 600);
  }

  // ---- scoring -------------------------------------------------------------

  function isEditableField(el) {
    const tag = el.tagName;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "").toLowerCase();
      return TEXT_TYPES.has(type) && !el.disabled && !el.readOnly;
    }
    if (tag === "TEXTAREA") return !el.disabled && !el.readOnly;
    return el.isContentEditable;
  }

  function scoreField(el) {
    if (!isEditableField(el) || !isVisible(el)) return -Infinity;

    const tag = el.tagName;
    const type = (el.getAttribute("type") || "").toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    const name = (el.getAttribute("name") || "").toLowerCase();
    const text = attrText(el);
    const form = el.form || deepClosest(el, "form");
    let score = 0;

    if (type === "search") score += 40;
    if (role === "searchbox") score += 40;
    if (role === "combobox") score += 5;
    if ((el.getAttribute("enterkeyhint") || "").toLowerCase() === "search") score += 20;
    if (NAME_HINTS.has(name)) score += 25;
    if (KEYWORDS.test(text)) score += 30;
    if (deepClosest(el, '[role="search"], search')) score += 40;
    if (form) {
      const formText = [form.getAttribute("action"), form.id, form.getAttribute("class"),
        form.getAttribute("aria-label"), form.getAttribute("name")].filter(Boolean).join(" ");
      if (KEYWORDS.test(formText)) score += 25;
      if (form.querySelector('input[type="password"]')) score -= 60;
    }
    if (deepClosest(el, 'header, nav, [role="banner"], [role="navigation"]')) score += 10;

    if (NEGATIVE.test(text)) score -= 40;
    if (BAD_AUTOCOMPLETE.test(el.getAttribute("autocomplete") || "")) score -= 40;
    // Plain textareas/contenteditables are usually comment or chat boxes.
    if (tag === "TEXTAREA" || (tag !== "INPUT" && el.isContentEditable)) {
      if (!KEYWORDS.test(text) && !NAME_HINTS.has(name) && role !== "searchbox") score -= 40;
    }

    const rect = el.getBoundingClientRect();
    const top = rect.top + window.scrollY;
    if (top < 250) score += 10;

    return score;
  }

  function findCandidates() {
    const seen = new Set();
    const scored = [];
    for (const el of deepQueryAll(FIELD_SELECTOR)) {
      if (seen.has(el)) continue;
      seen.add(el);
      const score = scoreField(el);
      if (score >= MIN_SCORE) {
        const rect = el.getBoundingClientRect();
        scored.push({ el, score, top: rect.top + window.scrollY, left: rect.left });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.top - b.top || a.left - b.left);
    return scored.map((entry) => entry.el);
  }

  function findOpeners() {
    const scored = [];
    for (const el of deepQueryAll(OPENER_SELECTOR)) {
      if (isEditableField(el) || !isVisible(el)) continue;
      if (el.tagName === "A") {
        const href = (el.getAttribute("href") || "").trim();
        // Real links navigate away; only accept in-page toggles.
        if (href && !href.startsWith("#") && !href.toLowerCase().startsWith("javascript:")) continue;
      }
      const ownText = (el.textContent || "").trim();
      const text = attrText(el) + " " + (ownText.length <= 30 ? ownText : "");
      if (!KEYWORDS.test(text) || NEGATIVE.test(text) || OPENER_NEGATIVE.test(text)) continue;
      if ((el.getAttribute("type") || "").toLowerCase() === "submit") continue;
      let score = 10;
      if (/search|cerca|ricerca/i.test(el.getAttribute("aria-label") || "")) score += 20;
      if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") score += 10;
      if (deepClosest(el, 'header, nav, [role="banner"], [role="navigation"]')) score += 10;
      const rect = el.getBoundingClientRect();
      scored.push({ el, score, top: rect.top + window.scrollY });
    }
    scored.sort((a, b) => b.score - a.score || a.top - b.top);
    return scored.map((entry) => entry.el);
  }

  // ---- actions -------------------------------------------------------------

  function flash(el) {
    const prevOutline = el.style.getPropertyValue("outline");
    const prevPriority = el.style.getPropertyPriority("outline");
    const prevOffset = el.style.getPropertyValue("outline-offset");
    el.style.setProperty("outline", "2px solid #ff5a36", "important");
    el.style.setProperty("outline-offset", "2px", "important");
    setTimeout(() => {
      el.style.setProperty("outline", prevOutline, prevPriority);
      el.style.setProperty("outline-offset", prevOffset);
      if (!el.getAttribute("style")) el.removeAttribute("style");
    }, 700);
  }

  function selectContents(el) {
    if (typeof el.select === "function") {
      try { el.select(); } catch (_) { /* some input types refuse select() */ }
      return;
    }
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function focusField(el) {
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    el.focus({ preventScroll: true });
    if (deepActiveElement() !== el) {
      // Some framework comboboxes only accept focus after a click.
      el.click();
      el.focus({ preventScroll: true });
    }
    if (deepActiveElement() !== el) return false;
    selectContents(el);
    flash(el);
    return true;
  }

  function toast(message) {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.textContent = message;
    box.setAttribute("style", [
      "position:fixed", "top:16px", "left:50%", "transform:translateX(-50%)",
      "z-index:2147483647", "padding:8px 14px", "border-radius:8px",
      "background:rgba(20,20,20,.92)", "color:#fff",
      "font:13px/1.4 system-ui,sans-serif", "box-shadow:0 4px 16px rgba(0,0,0,.3)",
      "pointer-events:none", "transition:opacity .3s", "opacity:1"
    ].join(";"));
    shadow.appendChild(box);
    document.documentElement.appendChild(host);
    setTimeout(() => { box.style.opacity = "0"; }, 1400);
    setTimeout(() => host.remove(), 1800);
  }

  function waitFor(probe, timeoutMs) {
    return new Promise((resolve) => {
      const started = performance.now();
      const tick = () => {
        const hit = probe();
        if (hit) return resolve(hit);
        if (performance.now() - started >= timeoutMs) return resolve(null);
        setTimeout(tick, 80);
      };
      tick();
    });
  }

  function focusedTextField() {
    const active = deepActiveElement();
    return active && isEditableField(active) && isVisible(active) ? active : null;
  }

  async function runRule(rule) {
    if (rule.open) {
      const opener = deepQuery(rule.open);
      if (!opener) return { status: "rule-open-missing", rule: rule.line };
      opener.click();
      const field = await waitFor(() => {
        const el = deepQuery(rule.input);
        return el && isVisible(el) ? el : null;
      }, OPEN_WAIT_MS);
      if (!field) return { status: "rule-input-missing", rule: rule.line };
      focusField(field);
      return { status: "rule", rule: rule.line };
    }
    const field = deepQuery(rule.input);
    if (!field) return { status: "rule-input-missing", rule: rule.line };
    focusField(field);
    return { status: "rule", rule: rule.line };
  }

  async function run(rulesText) {
    const rulesApi = globalThis.__searchFocusRules;
    if (rulesApi && rulesText) {
      const { rules } = rulesApi.parseRules(rulesText);
      const rule = rulesApi.ruleForHost(rules, location.hostname);
      if (rule) {
        const result = await runRule(rule);
        if (result.status === "rule") return result;
        // Broken rule: fall through to the heuristic instead of doing nothing.
      }
    }

    const candidates = findCandidates();
    if (candidates.length) {
      const active = deepActiveElement();
      const index = candidates.indexOf(active);
      const start = index >= 0 ? index + 1 : 0;
      // Walk from the next candidate; skip any that silently refuse focus.
      for (let offset = 0; offset < candidates.length; offset++) {
        const next = candidates[(start + offset) % candidates.length];
        if (next === active && candidates.length > 1) continue;
        if (focusField(next)) {
          return { status: index >= 0 ? "cycled" : "focused", candidates: candidates.length };
        }
      }
    }

    const before = deepActiveElement();
    // Only ever click one opener: clicking a chain of guesses is how you end up
    // opening menus and dialogs the user never asked for.
    const opener = findOpeners()[0];
    if (opener) {
      opener.click();
      const field = await waitFor(() => {
        const focused = focusedTextField();
        if (focused && focused !== before) return focused;
        return findCandidates()[0] || null;
      }, OPEN_WAIT_MS);
      if (field) {
        focusField(field);
        return { status: "opened", candidates: 1 };
      }
    }

    toast("Search Focus: no search box found on this page");
    return { status: "none", candidates: 0 };
  }

  globalThis.__searchFocus = { run, findCandidates, findOpeners, scoreField };
})();
