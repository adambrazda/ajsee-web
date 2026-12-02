"""Real-browser release check for event detail navigation (no consent or ticket clicks).

Usage: python -m pip install playwright
       python -m playwright install chromium
       python tests/detail-mobile-menu-browser.py https://deploy-preview-325--ajsee-demo.netlify.app
Optional: --browser webkit (install webkit separately). This is a manual release
check, not a dependency of the production build.
"""
import argparse
from urllib.request import urlopen
from urllib.parse import urlparse
from xml.etree import ElementTree as ET
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("origin")
parser.add_argument("--browser", choices=["chromium", "webkit"], default="chromium")
args = parser.parse_args()
origin = args.origin.rstrip("/")
assert urlparse(origin).scheme in ("http", "https")
with urlopen(origin + "/sitemap.xml", timeout=30) as response:
    sitemap = ET.fromstring(response.read())
routes = [urlparse(n.text).path for n in sitemap.findall(".//{*}loc")]
langs = ("cs", "en", "de", "sk", "pl", "hu")
active_slug = "jesus-christ-superstar-ostrava-2026-12-13"
# Verify a real localized detail in each language, plus the Czech landing.
targets = []
for lang in langs:
    prefix = "" if lang == "cs" else "/" + lang
    detail = prefix + "/udalosti/" + active_slug + "/"
    assert detail in routes, detail
    targets.append(detail)
targets.extend(p for p in routes if p.startswith("/akce/"))
with sync_playwright() as pw:
    browser = getattr(pw, args.browser).launch()
    page = browser.new_page(viewport={"width": 900, "height": 900})
    checks = 0
    try:
        for route in targets:
            for width in (375, 950, 951, 1024, 1100):
                page.set_viewport_size({"width": width, "height": 900})
                response = page.goto(origin + route, wait_until="domcontentloaded")
                assert response and response.ok, route
                button = page.locator(".hamburger-btn")
                nav = page.locator(".main-nav")
                expect(button).to_be_visible()
                expect(nav).to_be_hidden()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (route, width)
                # elementFromPoint checks actual hit-testing, not just visibility.
                assert button.evaluate("""b => {
                    const r = b.getBoundingClientRect();
                    const hit = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                    return hit === b || b.contains(hit);
                }"""), (route, width, "hamburger covered")
                button.click()
                expect(nav).to_be_visible()
                expect(button).to_have_attribute("aria-expanded", "true")
                expect(page.locator(".menu-close")).to_be_focused()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (route, width, "open overflow")
                page.keyboard.press("Escape")
                expect(nav).to_be_hidden()
                expect(button).to_be_focused()
                button.click()
                expect(page.locator(".menu-close")).to_be_focused()
                page.set_viewport_size({"width": 1280, "height": 900})
                expect(button).to_have_attribute("aria-expanded", "false")
                assert page.evaluate("document.body.style.overflow !== 'hidden'")
                active = nav.locator('a[aria-current="page"]')
                expect(active.first if active.count() else nav.locator("a[href]").first).to_be_focused()
                checks += 1
        print(f"PASS: {checks} real-browser route/viewport scenarios ({args.browser})")
    finally:
        browser.close()
