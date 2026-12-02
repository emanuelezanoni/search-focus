// Per-site override rules, shared by the injected finder and the options page.
//
// One rule per line:
//   example.com   input#q                     -> focus this element
//   example.com   button.search-toggle -> input#q   -> click first, then focus
// Lines starting with "#" are comments. A host also matches its subdomains;
// the most specific (longest) host wins.
(() => {
  if (globalThis.__searchFocusRules) return;

  function parseRules(text) {
    const rules = [];
    const errors = [];
    String(text || "")
      .split(/\r?\n/)
      .forEach((raw, index) => {
        const line = raw.trim();
        if (!line || line.startsWith("#")) return;
        const match = line.match(/^(\S+)\s+(.+)$/);
        if (!match) {
          errors.push({ line: index + 1, message: "expected: <host> <selector>" });
          return;
        }
        const host = match[1].toLowerCase().replace(/^\*\./, "");
        const parts = match[2].split("->").map((part) => part.trim());
        if (parts.length > 2 || parts.some((part) => !part)) {
          errors.push({ line: index + 1, message: "expected: <host> [<open selector> ->] <input selector>" });
          return;
        }
        const rule = parts.length === 2
          ? { host, open: parts[0], input: parts[1], line: index + 1 }
          : { host, open: null, input: parts[0], line: index + 1 };
        rules.push(rule);
      });
    return { rules, errors };
  }

  function ruleForHost(rules, hostname) {
    const host = String(hostname || "").toLowerCase();
    let best = null;
    for (const rule of rules) {
      const matches = host === rule.host || host.endsWith("." + rule.host);
      if (matches && (!best || rule.host.length > best.host.length)) best = rule;
    }
    return best;
  }

  globalThis.__searchFocusRules = { parseRules, ruleForHost };
})();
