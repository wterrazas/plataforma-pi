import os

from playwright.sync_api import expect, sync_playwright

URL = os.environ.get("PIX_TEST_URL", "http://127.0.0.1:4300/")
ROUTES = (
    "", "transacoes", "transacoes/PIX-SIM-001", "inteligencia", "entidades",
    "fraudes", "seguranca", "performance", "investigacoes", "relatorios", "administracao",
)
AXE = os.environ["PIX_AXE_SCRIPT"]


def run(browser):
    problems = []
    for width, height in [(1440, 900), (390, 844)]:
        page = browser.new_page(viewport={"width": width, "height": height})
        for dark in (False, True):
            for route in ROUTES:
                page.goto(f"{URL}#/{route}")
                expect(page.locator("main h1")).to_be_visible()
                if dark:
                    page.get_by_role("button", name="Tema escuro").click()
                page.add_script_tag(path=AXE)
                result = page.evaluate("""async () => (await axe.run({
                  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
                })).violations.map(rule => ({ id: rule.id, nodes: rule.nodes.map(node => node.target) }))""")
                if result:
                    problems.append((width, dark, route, result))
                if page.evaluate("document.documentElement.scrollWidth > window.innerWidth"):
                    problems.append((width, dark, route, "document overflow"))
                # Reset the app state before the next route.
                page.goto("about:blank")
        page.close()
    assert not problems, "\n".join(map(str, problems))
    print(f"{len(ROUTES) * 4} combinações de rota, tema e viewport passaram no axe-core.")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
    run(browser)
    browser.close()
