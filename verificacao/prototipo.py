import csv
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

URL = os.environ.get("PIX_TEST_URL", "http://127.0.0.1:4300/")


def run(browser):
    page = browser.new_page(accept_downloads=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL)
    page.keyboard.press("Tab")
    expect(page.get_by_role("link", name="Ir ao conteúdo")).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator("#conteudo")).to_be_focused()
    expect(page.get_by_role("heading", name="Bem-Vindo à Plataforma Pix")).to_be_visible()
    expect(page.get_by_role("heading", name="Resultado financeiro")).to_be_visible()
    page.get_by_label("Período do dashboard").select_option("2026-11")
    expect(page.get_by_text("R$ 185,40")).to_be_visible()
    page.get_by_text("Ver dados do gráfico").click()
    expect(page.get_by_role("row")).to_have_count(4)
    page.get_by_role("link", name="01/11").click()
    expect(page.get_by_role("status")).to_have_text("1 operação encontrada")
    top_search = page.get_by_role("searchbox", name="Pesquisar operação ou Request-ID")
    top_search.fill("REQ-SIM-202")
    top_search.press("Enter")
    expect(page.get_by_role("searchbox", name="Operação ou Request-ID", exact=True)).to_have_value("REQ-SIM-202")
    expect(page.get_by_role("link", name="PIX-SIM-002")).to_be_visible()
    page.get_by_role("link", name="Dashboard").click()
    page.get_by_role("link", name="Consultar transações").click()
    page.get_by_role("button", name="Próxima").click()
    expect(page.get_by_text("Página 2 de 2")).to_be_visible()
    search = page.get_by_role("searchbox", name="Operação ou Request-ID", exact=True)
    search.fill("inexistente")
    expect(page.get_by_role("status")).to_have_text("0 operações encontradas")
    search.fill("REQ-SIM-202")
    page.get_by_role("link", name="PIX-SIM-002").click()
    expect(page.get_by_text("Resultado financeiro", exact=True)).to_be_visible()
    expect(page.get_by_text("A chamada excedeu", exact=False)).to_be_visible()
    for mode, evidence in [
        ("Árvore de chamadas", "Liquidação · REQ-SIM-202"),
        ("Sequência", "Entrada Pix → Liquidação"),
        ("Waterfall", "1000 ms"),
    ]:
        page.get_by_label("Visualização").select_option(mode)
        expect(page.get_by_text(evidence, exact=False).first).to_be_visible()
    page.get_by_text("Requests e responses sintéticos").click()
    expect(page.get_by_text('"simulated": true', exact=False).first).to_be_visible()
    page.get_by_label("Formato", exact=True).select_option("xml")
    page.get_by_label("Filtrar trechos pelo Request-ID").fill("REQ-SIM-203")
    expect(page.get_by_text('<request id="REQ-SIM-203" />', exact=False)).to_be_visible()
    page.get_by_label("Operação de referência").select_option("PIX-SIM-001")
    expect(page.get_by_text("Diferença de valor", exact=False)).to_be_visible()
    page.get_by_role("button", name="Vincular evidência ao caso").click()
    page.get_by_role("link", name="Abrir CASO-01").click()
    page.get_by_role("button", name="Editar CASO-01").click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    expect(page.get_by_role("button", name="Editar CASO-01")).to_be_focused()
    page.get_by_role("button", name="Editar CASO-01").click()
    dialog.get_by_label("Situação").select_option("Em investigação")
    dialog.get_by_label("Nota de investigação").fill("Evidência sintética revisada")
    dialog.get_by_role("button", name="Salvar investigação").click()
    expect(page.get_by_text("Evidência sintética revisada")).to_be_visible()

    nav = page.get_by_role("navigation", name="Navegação principal")
    nav.get_by_role("link", name="Inteligência transacional").click()
    page.get_by_label("Faixa de dias").select_option("1")
    page.get_by_role("link", name="Novembro de 2026").click()
    expect(page.get_by_role("status")).to_have_text("1 operação encontrada")
    page.get_by_role("link", name="PIX-SIM-001").click()
    page.get_by_role("link", name="Voltar às transações").click()
    expect(page.get_by_role("status")).to_have_text("1 operação encontrada")

    nav.get_by_role("link", name="Inteligência transacional").click()
    page.get_by_label("Calendário", exact=True).select_option("ultimo")
    expect(page.get_by_text("Sem operações nessa janela.")).to_be_visible()
    page.get_by_label("Calendário", exact=True).select_option("quinto")
    page.get_by_label("Análise", exact=True).select_option("funnel")
    expect(page.get_by_text("Recebidas: 6")).to_be_visible()
    page.get_by_label("Análise", exact=True).select_option("cohort")
    expect(page.get_by_role("columnheader", name="Recorrentes")).to_be_visible()
    page.get_by_role("link", name="Novembro de 2026").click()
    expect(page.get_by_role("status")).to_have_text("3 operações encontradas")

    nav.get_by_role("link", name="Entidades e relacionamentos").click()
    page.get_by_label("Pagador sintético").select_option("BETA")
    page.get_by_role("link", name="Consultar operações do pagador").click()
    expect(page.get_by_role("status")).to_have_text("2 operações encontradas")

    nav.get_by_role("link", name="Fraudes e regras").click()
    page.get_by_label("Nome da regra").fill("Revisão de valores")
    page.get_by_label("Limite em reais").fill("300")
    page.get_by_label("Resultado exigido").select_option("Rejeitada")
    page.get_by_role("button", name="Criar regra simulada").click()
    page.get_by_role("button", name="Testar Revisão de valores").click()
    expect(page.get_by_role("status")).to_have_text("1 sinal em 6 operações.")
    page.get_by_role("button", name="Pausar Revisão de valores").click()
    expect(page.get_by_role("button", name="Ativar Revisão de valores")).to_be_visible()

    nav.get_by_role("link", name="Segurança de APIs").click()
    expect(page.get_by_role("heading", name="Eventos para triagem")).to_be_visible()
    nav.get_by_role("link", name="Performance e qualidade").click()
    page.get_by_label("Fonte simulada").select_option("error")
    expect(page.get_by_role("alert")).to_contain_text("Falha simulada")
    page.get_by_label("Fonte simulada").select_option("partial")
    expect(page.get_by_role("status")).to_contain_text("Fonte parcial")
    expect(page.get_by_text("em 1 de 3 operações", exact=False)).to_be_visible()

    nav.get_by_role("link", name="Relatórios").click()
    page.get_by_label("Mês do relatório").select_option("2026-11")
    with page.expect_download() as download:
        page.get_by_role("link", name="Baixar CSV sintético").click()
    with Path(download.value.path()).open(encoding="utf-8") as file:
        records = list(csv.DictReader(file))
    assert len(records) == 3 and all(row["data"].startswith("2026-11") for row in records)

    page.get_by_role("button", name="Simular falha da geração").click()
    expect(page.get_by_text("Falhou", exact=False)).to_be_visible()
    page.get_by_role("button", name="Gerar novamente 1").click()
    expect(page.get_by_role("link", name="Baixar relatório 2")).to_be_visible()

    nav.get_by_role("link", name="Administração e auditoria").click()
    expect(page.get_by_role("status")).to_contain_text("Acesso restrito")
    page.get_by_label("Perfil simulado").select_option("Auditoria")
    expect(page.get_by_text("Exportação CSV sintética")).to_be_visible()
    expect(page.get_by_text("CASO-01 atualizado")).to_be_visible()

    page.get_by_label("Perfil simulado").select_option("Administração")
    page.get_by_label("Retenção dos relatórios").select_option("90")
    page.get_by_role("button", name="Registrar retenção simulada").click()
    expect(page.get_by_text("Retenção configurada na sessão: 90 dias.")).to_be_visible()

    page.set_viewport_size({"width": 390, "height": 844})
    page.get_by_role("button", name="Tema escuro").click()
    expect(page.locator("body")).to_have_class("dark")
    page.get_by_role("button", name="Menu", exact=True).click()
    nav.get_by_role("link", name="Dashboard").click()
    expect(page.get_by_role("heading", name="Bem-Vindo à Plataforma Pix")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth === window.innerWidth")
    page.goto(URL + "#/transacoes/PIX-INEXISTENTE")
    expect(page.get_by_role("heading", name="Operação indisponível")).to_be_visible()
    assert not errors, errors


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
    run(browser)
    browser.close()
    print("Fluxos do protótipo conferidos no Chromium, incluindo teclado e viewport móvel.")
