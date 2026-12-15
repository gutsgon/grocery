/**
 * E2E da Spec 04 — Alertas de validade/estoque + fila WhatsApp offline-first.
 *
 * Roda contra o app real (Electron + SQLite), com banco isolado por execução.
 */

import { test, expect } from '@playwright/test';
import { iniciarApp, abrirJanelaGestao, hojeMais, type AppTeste } from './helpers/app';

test.describe('Spec 04 — Alertas e fila do WhatsApp', () => {
  let app: AppTeste;

  test.beforeEach(async () => {
    app = await iniciarApp();
  });

  test.afterEach(async () => {
    await app.fechar();
  });

  test('1. alerta de validade e estoque baixo aparecem na Gestão', async () => {
    // Lote vence em 2 dias (produto com override de 5 dias) e café com
    // estoque abaixo do mínimo.
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );
    app.executar("UPDATE products SET estoque_atual = 1 WHERE id = 'prd-cafe'");
    const granel = app.consultar<{ id: string }>(
      'SELECT id FROM products WHERE nome = ?', 'Canela em Pó (granel)'
    );
    app.executar('UPDATE product_batches SET quantidade_atual = 250 WHERE product_id = ?', granel.id);
    app.executar('UPDATE products SET estoque_atual = 250, estoque_minimo = 500 WHERE id = ?', granel.id);

    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');

    await expect(gestao.getByTestId('alerta-item')).toHaveCount(3);

    const validade = gestao.locator('[data-testid="alerta-item"][data-tipo="VALIDADE_PROXIMA"]');
    await expect(validade).toHaveCount(1);
    await expect(validade).toContainText('Pimenta-do-Reino');
    await expect(validade).toContainText('LT-2026-002');
    await expect(validade).toContainText('Vence em 2 dia(s)');

    const baixo = gestao.locator('[data-testid="alerta-item"][data-tipo="ESTOQUE_BAIXO"]');
    await expect(baixo).toHaveCount(2);
    await expect(baixo.filter({ hasText: 'Café Moído 250g' })).toContainText('Estoque baixo');
    const baixoGranel = baixo.filter({ hasText: 'Canela em Pó (granel)' });
    await expect(baixoGranel).toContainText('250 g');
    await expect(baixoGranel).toContainText('mínimo 500 g');
  });

  test('2. reavaliar não duplica alertas (dedupe por dia)', async () => {
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );

    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    // Segunda geração no mesmo dia → mesmo alerta, nenhuma duplicata.
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    const chaves = app.listar<{ dedupe_key: string }>(
      'SELECT dedupe_key FROM whatsapp_outbox'
    );
    const unicas = new Set(chaves.map((c) => c.dedupe_key));
    expect(chaves.length).toBe(unicas.size);
  });

  test('3. resolver dispensa o alerta do dia', async () => {
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );

    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    await gestao.click('[data-testid="alerta-resolver"]');

    await expect(gestao.getByTestId('alerta-item')).toContainText('Resolvido hoje');

    const resolucoes = app.listar<{ dedupe_key: string }>(
      'SELECT dedupe_key FROM alert_resolutions'
    );
    expect(resolucoes).toHaveLength(1);
    expect(resolucoes[0].dedupe_key).toContain('VALIDADE:prd-pimenta');
  });

  test('4. janela padrão de validade é configurável e aplicada', async () => {
    // O lote de pimenta tem override próprio; afaste-o para isolar o teste do padrão global.
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(30)
    );

    // Lote do chá (sem override por produto) vence amanhã.
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-001'",
      hojeMais(1)
    );

    const gestao = await abrirJanelaGestao(app.app, app.page, 'config');
    await gestao.fill('[data-testid="config-dias-validade"]', '0');
    await gestao.click('[data-testid="config-salvar-alertas"]');

    const config = app.consultar<{ alerta_validade_dias_padrao: number }>(
      'SELECT alerta_validade_dias_padrao FROM settings WHERE id = 1'
    );
    expect(config.alerta_validade_dias_padrao).toBe(0);

    await gestao.click('[data-testid="nav-alertas"]');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(
      gestao.locator('[data-testid="alerta-item"][data-tipo="VALIDADE_PROXIMA"]')
    ).toHaveCount(0);
  });

  test('5. enviar WhatsApp enfileira a mensagem (offline-first)', async () => {
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );
    app.executar(
      "UPDATE settings SET whatsapp_numero = '+5511999999999', whatsapp_ativo = 1 WHERE id = 1"
    );

    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    await gestao.click('[data-testid="alerta-enviar-whatsapp"]');

    // Vai para a fila
    await expect(gestao.getByTestId('outbox-lista')).toBeVisible();
    await expect(gestao.getByTestId('outbox-item')).toHaveCount(1);
    await expect(gestao.getByTestId('outbox-item')).toContainText('Pimenta-do-Reino');

    const itens = app.listar<{ status: string; mensagem: string; telefone: string }>(
      'SELECT status, mensagem, telefone FROM whatsapp_outbox'
    );
    expect(itens).toHaveLength(1);
    expect(itens[0].status).toBe('PENDENTE');
    expect(itens[0].telefone).toBe('+5511999999999');
    expect(itens[0].mensagem).toContain('Pimenta-do-Reino');
  });

  test('6. com WhatsApp desativado nada é enfileirado', async () => {
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );
    app.executar("UPDATE settings SET whatsapp_ativo = 0 WHERE id = 1");

    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    // Alerta interno continua visível…
    await expect(gestao.getByTestId('alerta-item')).toBeVisible();
    // …mas nada vai para a fila.
    const itens = app.listar<{ id: number }>('SELECT id FROM whatsapp_outbox');
    expect(itens).toHaveLength(0);
  });

  test('7. badge do PDV abre a Gestão já na tela de alertas', async () => {
    app.executar(
      "UPDATE product_batches SET validade = ? WHERE codigo_lote = 'LT-2026-002'",
      hojeMais(2)
    );

    // Abre a Gestão, reavalia (o main avisa o PDV) e confere a faixa no PDV.
    const gestao = await abrirJanelaGestao(app.app, app.page, 'alertas');
    await gestao.click('[data-testid="alertas-reavaliar"]');
    await expect(gestao.getByTestId('alerta-item')).toHaveCount(1);

    // Aviso não intrusivo no PDV (nunca modal durante a venda).
    await expect(app.page.getByRole('alert')).toContainText('Alertas');

    // O badge leva para a tela de alertas.
    await app.page.click('button[aria-label^="Alertas:"]');
    await expect(gestao.getByTestId('alertas-bloco')).toHaveCount(2);
  });
});
