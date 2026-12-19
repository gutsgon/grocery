/**
 * Inicialização do banco: aplica migrations e insere dados iniciais (seed) apenas
 * quando o banco está vazio (primeira execução).
 */

import Database from 'better-sqlite3';
import { app } from 'electron';
import { getDb, withTransaction } from './db';
import { MIGRATIONS, CURRENT_VERSION } from './migrations';

const NOW = () => new Date().toISOString();

/** Nome inicial configurável sem acoplar a aplicação a um estabelecimento. */
export function getNomeLojaPadrao(): string {
  return process.env.SHOP_NAME?.trim() || 'Empório Nature';
}

function applyMigrations(db: Database.Database): void {
  const row = db.pragma('user_version', { simple: true }) as number;
  const current = Number(row) || 0;

  if (current >= CURRENT_VERSION) return;

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    if (migration.version === 4) {
      // v4 reconstrói products para remover o UNIQUE global de codigo_barras.
      // SQLite exige foreign_keys OFF fora da transação para esse rebuild.
      db.pragma('foreign_keys = OFF');
      try {
        withTransaction(db, (d) => d.exec(migration.sql));
      } finally {
        db.pragma('foreign_keys = ON');
      }
      const violacoes = db.pragma('foreign_key_check') as Array<Record<string, unknown>>;
      if (violacoes.length > 0) throw new Error('Migration v4 deixou vínculos inválidos: ' + JSON.stringify(violacoes.slice(0, 5)));
    } else {
      withTransaction(db, (d) => d.exec(migration.sql));
    }
  }
}

function seedIfEmpty(db: Database.Database): void {
  // Em produção, o catálogo começa vazio por regra. Portanto, products não pode
  // ser usado como indicador de que o seed já foi executado: isso repetiria o
  // INSERT de settings em todo boot e quebraria pela chave primária id = 1.
  const settings = db.prepare('SELECT 1 FROM settings WHERE id = 1').get();
  if (settings) return;

  withTransaction(db, (d) => {
    const now = NOW();

    // Settings padrão (PT-BR / BRL)
    d.prepare(
      `INSERT INTO settings (id, nome_loja, endereco, telefone, cnpj, whatsapp_numero,
        whatsapp_ativo, alerta_validade_dias_padrao, estoque_baixo_padrao, atualizado_em)
       VALUES (1, ?, ?, ?, ?, ?, 0, 7, 5, ?)`
    ).run(
      getNomeLojaPadrao(),
      null,
      null,
      null,
      null,
      now
    );

    // Categorias iniciais
    const categorias = [
      { id: 'cat-cafe', nome: 'Cafés' },
      { id: 'cat-cha', nome: 'Chás' },
      { id: 'cat-tempero', nome: 'Temperos' },
      { id: 'cat-granel', nome: 'Grãos & Granel' },
      { id: 'cat-doce', nome: 'Doces & Naturais' },
    ];
    const insCat = d.prepare(
      'INSERT INTO categories (id, nome, ativo) VALUES (?, ?, 1)'
    );
    for (const c of categorias) insCat.run(c.id, c.nome);

    // Produtos de exemplo (seed apenas para desenvolvimento/teste)
    const insProd = d.prepare(
      `INSERT INTO products (id, nome, categoria_id, codigo_barras, tipo_venda,
        preco_venda_centavos, custo_centavos, estoque_atual, estoque_minimo,
        alerta_validade_dias, ativo, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    const insBatch = d.prepare(
      `INSERT INTO product_batches (id, product_id, codigo_lote, quantidade_inicial,
        quantidade_atual, validade, custo_centavos, recebido_em, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insMov = d.prepare(
      `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id,
        sale_item_id, motivo, criado_em)
       VALUES (?, ?, 'ENTRADA', ?, null, null, ?, ?)`
    );

    const produtos: Array<{
      id: string;
      nome: string;
      cat: string;
      barras?: string;
      tipo: 'UN' | 'G';
      precoKgCentavos: number;
      custo: number;
      qtd: number;
      min: number;
      alertaDias?: number;
      lote?: string;
      validade?: string;
    }> = [
      { id: 'prd-cha-verde', nome: 'Chá Verde 50g', cat: 'cat-cha', tipo: 'UN', precoKgCentavos: 0, custo: 800, qtd: 30, min: 5, lote: 'LT-2026-001', validade: '2027-06-01' },
      { id: 'prd-canela', nome: 'Canela em Pó (granel)', cat: 'cat-tempero', barras: '7891000000001', tipo: 'G', precoKgCentavos: 4500, custo: 2200, qtd: 1000, min: 200, alertaDias: 3 },
      { id: 'prd-cafe', nome: 'Café Moído 250g', cat: 'cat-cafe', barras: '7891000000002', tipo: 'UN', precoKgCentavos: 0, custo: 1500, qtd: 20, min: 5 },
      { id: 'prd-azeite', nome: 'Azeite de Oliva 500ml', cat: 'cat-granel', barras: '7891000000003', tipo: 'UN', precoKgCentavos: 0, custo: 3500, qtd: 12, min: 3 },
      { id: 'prd-pimenta', nome: 'Pimenta-do-Reino (granel)', cat: 'cat-tempero', tipo: 'G', precoKgCentavos: 3200, custo: 1500, qtd: 500, min: 100, lote: 'LT-2026-002', validade: '2026-12-15', alertaDias: 5 },
    ];

    // Produtos fictícios existem somente em desenvolvimento e testes. O instalador
    // de produção inicia com catálogo vazio, pronto para o cadastro real da loja.
    const incluirProdutosDemo = !app.isPackaged || process.env.EMPORIO_SEED_DEMO === 'true';
    if (incluirProdutosDemo) {
      for (const p of produtos) {
      insProd.run(
        p.id,
        p.nome,
        p.cat,
        p.barras ?? null,
        p.tipo,
        p.tipo === 'G' ? p.precoKgCentavos : p.precoKgCentavos > 0 ? p.precoKgCentavos : 1200,
        p.custo,
        p.qtd,
        p.min,
        p.alertaDias ?? null,
        now,
        now
      );
      if (p.lote) {
        const batchId = `batch-${p.id}-${p.lote}`;
        insBatch.run(
          batchId,
          p.id,
          p.lote,
          p.qtd,
          p.qtd,
          p.validade ?? null,
          p.custo,
          now,
          now
        );
        insMov.run(p.id, batchId, p.qtd, 'Entrada inicial (seed)', now);
      } else {
        insMov.run(p.id, null, p.qtd, 'Entrada inicial (seed)', now);
      }
      }
    }

    // Contador de vendas diárias
    d.prepare('INSERT INTO counters (nome, valor) VALUES (?, 0)').run('venda_diaria');

    d.prepare(
      `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
       VALUES (?, 'Sistema', 'Seed', null, ?, ?)`
    ).run('Sistema', JSON.stringify({ msg: incluirProdutosDemo ? 'Banco inicializado com dados de demonstração' : 'Banco de produção inicializado sem produtos de demonstração' }), now);
  });
}

export function initDb(): void {
  const db = getDb();
  applyMigrations(db);
  seedIfEmpty(db);

  // Migra somente o nome padrão legado; nomes personalizados pelo lojista são preservados.
  withTransaction(db, (d) => {
    d.prepare(
      "UPDATE settings SET nome_loja = ? WHERE id = 1 AND nome_loja = 'Empório Natural'"
    ).run(getNomeLojaPadrao());
  });
}
