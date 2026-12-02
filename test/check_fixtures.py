#!/usr/bin/env python3
"""Run the finder against synthetic pages in a real browser engine.

Usage:
    python3 test/check_fixtures.py [--browser chromium|firefox] [--url URL ...]

Fixtures mark the expected element with data-expect="1" (or none at all when
nothing should be found). --url additionally reports what the finder picks on
live pages (informational, no assertions).
"""
import argparse
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Live sites serve different markup to "HeadlessChrome"; pretend to be Firefox.
FIREFOX_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
SCRIPTS = [(ROOT / "src" / name).read_text() for name in ("rules.js", "finder.js")]

FIXTURES = {
    "type-search-beats-newsletter": """
        <header><input type="search" data-expect="1" placeholder="Search docs"></header>
        <main><input type="text" name="name" placeholder="Your name"></main>
        <footer><form><input type="text" placeholder="Email for our newsletter"></form></footer>
    """,
    "google-style-textarea": """
        <form action="/search" role="search">
          <textarea name="q" aria-label="Cerca" data-expect="1"></textarea>
        </form>
        <textarea placeholder="Leave a comment"></textarea>
    """,
    "italian-placeholder-only": """
        <div class="top"><input placeholder="Cerca prodotti" data-expect="1"></div>
        <input placeholder="Quantità" name="qty">
    """,
    "search-behind-button": """
        <header>
          <button aria-label="Search" onclick="
            document.getElementById('box').hidden = false;
            document.getElementById('field').focus();">🔍</button>
          <div id="box" hidden><input id="field" type="text" name="q" data-expect="1"></div>
        </header>
    """,
    "search-behind-button-delayed": """
        <header>
          <button class="search-toggle" onclick="
            setTimeout(() => document.getElementById('box').hidden = false, 300);">🔍</button>
          <div id="box" hidden><input type="search" data-expect="1"></div>
        </header>
    """,
    "open-shadow-dom": """
        <site-search></site-search>
        <script>
          customElements.define('site-search', class extends HTMLElement {
            connectedCallback() {
              const root = this.attachShadow({ mode: 'open' });
              root.innerHTML = '<div role="search"><input data-expect="1" placeholder="Search"></div>';
            }
          });
        </script>
    """,
    "nothing-to-find": """
        <form><input name="username"><input type="password"></form>
        <textarea placeholder="Write a reply"></textarea>
        <a href="/search">Search page (real link, must not be clicked)</a>
    """,
    "login-text-field-is-not-search": """
        <form><input type="text" name="login" placeholder="Login"><input type="password"></form>
        <nav><input type="search" aria-label="Search site" data-expect="1"></nav>
    """,
    "hidden-search-ignored": """
        <input type="search" style="display:none">
        <input type="search" style="visibility:hidden">
        <div style="margin-top:900px"><input type="search" data-expect="1"></div>
    """,
    "inert-panel-opened-by-button": """
        <header>
          <button aria-label="Apri ricerca" onclick="document.getElementById('panel').inert = false;">🔍</button>
          <button type="submit" aria-label="Esegui ricerca">go</button>
          <div id="panel" inert><input type="search" name="query" data-expect="1"></div>
        </header>
        <nav style="position:fixed;left:-700px;width:600px"><input type="search" placeholder="Ricerca nel menu"></nav>
    """,
    "close-button-is-not-an-opener": """
        <button aria-label="Close search">x</button>
        <p>No search field here.</p>
    """,
}

CYCLE_FIXTURE = """
    <header><input type="search" id="a" placeholder="Search"></header>
    <aside style="margin-top:400px"><input type="search" id="b" placeholder="Search in this section"></aside>
"""

RULE_FIXTURE = """
    <header><input type="search" id="auto"></header>
    <div id="custom"><input id="target" placeholder="Filter"></div>
"""


def inject(page):
    for source in SCRIPTS:
        page.evaluate(source)


def active_info(page):
    return page.evaluate("""() => {
        let el = document.activeElement;
        while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
        if (!el || el === document.body) return null;
        return { tag: el.tagName, id: el.id, expect: el.getAttribute('data-expect'),
                 name: el.getAttribute('name'), placeholder: el.getAttribute('placeholder'),
                 aria: el.getAttribute('aria-label') };
    }""")


def run_fixture(page, html, rules=""):
    page.set_content(f"<!doctype html><html><body>{html}</body></html>")
    inject(page)
    result = page.evaluate("(rules) => globalThis.__searchFocus.run(rules)", rules)
    return result, active_info(page)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", default="chromium", choices=["chromium", "firefox"])
    parser.add_argument("--url", action="append", default=[])
    args = parser.parse_args()

    failures = 0
    with sync_playwright() as p:
        browser = getattr(p, args.browser).launch()
        page = browser.new_page(user_agent=FIREFOX_UA)

        for name, html in FIXTURES.items():
            expects_something = 'data-expect="1"' in html
            result, active = run_fixture(page, html)
            if expects_something:
                ok = bool(active and active.get("expect") == "1")
            else:
                ok = result["status"] == "none" and active is None
            failures += not ok
            print(f"{'PASS' if ok else 'FAIL'}  {name}: {result['status']} -> {active}")

        result, first = run_fixture(page, CYCLE_FIXTURE)
        second_result = page.evaluate("() => globalThis.__searchFocus.run('')")
        second = active_info(page)
        third_result = page.evaluate("() => globalThis.__searchFocus.run('')")
        third = active_info(page)
        ok = (first and first["id"] == "a" and second and second["id"] == "b"
              and third and third["id"] == "a" and second_result["status"] == "cycled")
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  cycle: {first} -> {second} -> {third} ({third_result['status']})")

        matched = page.evaluate("""() => {
            const { parseRules, ruleForHost } = globalThis.__searchFocusRules;
            const { rules, errors } = parseRules(
              '# comment\\nexample.com  #a\\nshop.example.com  .toggle -> #b\\nbad-line\\n');
            return {
              errors: errors.length,
              apex: ruleForHost(rules, 'example.com')?.input,
              sub: ruleForHost(rules, 'www.example.com')?.input,
              specific: ruleForHost(rules, 'eu.shop.example.com')?.open,
              none: ruleForHost(rules, 'notexample.com'),
            };
        }""")
        ok = matched == {"errors": 1, "apex": "#a", "sub": "#a", "specific": ".toggle", "none": None}
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  rule matching: {matched}")

        # Rules apply by hostname, so serve the fixture from a fake host.
        page.route("http://shop.test/**", lambda route: route.fulfill(
            content_type="text/html",
            body=f"<!doctype html><html><body>{RULE_FIXTURE}</body></html>"))
        page.goto("http://shop.test/")
        inject(page)
        result = page.evaluate("(r) => globalThis.__searchFocus.run(r)", "shop.test  #custom input")
        active = active_info(page)
        ok = result["status"] == "rule" and active and active["id"] == "target"
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  rule applied: {result} -> {active}")

        result = page.evaluate("(r) => globalThis.__searchFocus.run(r)", "shop.test  #does-not-exist")
        active = active_info(page)
        ok = result["status"] == "focused" and active and active["id"] == "auto"
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  broken rule falls back: {result} -> {active}")

        for url in args.url:
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(4000)
                inject(page)
                result = page.evaluate("() => globalThis.__searchFocus.run('')")
                print(f"LIVE  {url}: {result['status']} -> {active_info(page)}")
            except Exception as error:  # live pages are informational only
                print(f"LIVE  {url}: error {error}")

        browser.close()

    print(f"\n{failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
