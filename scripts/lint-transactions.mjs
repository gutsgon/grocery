/**
 * Lint custom: 100% das escritas em `src/main` dentro de `withTransaction`.
 *
 * Regra (Spec 02 — §11.3): nenhum `stmt.run(...)`/`stmt.exec(...)` executando
 * escrita pode ficar fora de uma transação.
 *
 * Como o better-sqlite3 é síncrono e o projeto usa a convenção de passar a
 * conexão da transação como parâmetro (`d`), a verificação é:
 *  1) write dentro do callback de `withTransaction(...)` → OK;
 *  2) write dentro de uma função que recebe o handle da transação (`d`/`db`)
 *     → OK se TODAS as chamadas dessa função estiverem (direta ou
 *     indiretamente) dentro de um callback de `withTransaction`;
 *  3) qualquer outro caso → violação.
 *
 * A análise de chamadas é global (todos os arquivos de `src/main`), porque
 * helpers transacionais (ex.: `registrarChave`) são chamados de outro módulo.
 *
 * Uso: npm run lint:transactions
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const RAIZ = path.resolve('src/main');
const IGNORAR_DIRS = new Set(['__tests__', 'node_modules']);
const METODOS_ESCRITA = new Set(['run', 'exec']);

/** Arquivos com escrita permitida fora de transação (infra do próprio DB). */
const ALLOWLIST = new Set([path.resolve('src/main/db/db.ts')]);

function listarArquivos(dir) {
  const saida = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entrada.isDirectory()) {
      if (IGNORAR_DIRS.has(entrada.name)) continue;
      saida.push(...listarArquivos(path.join(dir, entrada.name)));
    } else if (/\.tsx?$/.test(entrada.name)) {
      saida.push(path.join(dir, entrada.name));
    }
  }
  return saida;
}

function nomeDaFuncao(node) {
  if (
    (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) &&
    node.name
  ) {
    return node.name.text;
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const pai = node.parent;
    if (ts.isVariableDeclaration(pai) && ts.isIdentifier(pai.name)) {
      return pai.name.text;
    }
    if (ts.isPropertyAssignment(pai) && ts.isIdentifier(pai.name)) {
      return pai.name.text;
    }
  }
  return null;
}

/** Verifica se o nó está dentro do callback de `withTransaction(...)`. */
function dentroDeTransacao(node) {
  let atual = node.parent;
  while (atual) {
    if (
      ts.isCallExpression(atual) &&
      ts.isIdentifier(atual.expression) &&
      atual.expression.text === 'withTransaction'
    ) {
      return true;
    }
    atual = atual.parent;
  }
  return false;
}

/** Função (nomeada ou arrow atribuída) que contém o nó. */
function funcaoContenedora(node) {
  let atual = node.parent;
  while (atual) {
    if (
      ts.isFunctionDeclaration(atual) ||
      ts.isFunctionExpression(atual) ||
      ts.isArrowFunction(atual)
    ) {
      return atual;
    }
    atual = atual.parent;
  }
  return null;
}

function temParametroTransacao(fn) {
  return fn.parameters.some((p) => {
    const nome = ts.isIdentifier(p.name) ? p.name.text : '';
    return nome === 'd' || nome === 'db';
  });
}

/* ── Fase 1: parse global ─────────────────────────────────────── */

const arquivos = listarArquivos(RAIZ).filter(
  (a) => !ALLOWLIST.has(path.resolve(a))
);

const sourceFiles = arquivos.map((arquivo) => {
  const texto = fs.readFileSync(arquivo, 'utf8');
  return ts.createSourceFile(
    arquivo,
    texto,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
});

/** nome → chamadas encontradas em qualquer arquivo */
const chamadasGlobais = new Map();

sourceFiles.forEach((sourceFile, indiceArquivo) => {
  const visitar = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const lista = chamadasGlobais.get(node.expression.text) ?? [];
      lista.push({ indiceArquivo, node });
      chamadasGlobais.set(node.expression.text, lista);
    }
    ts.forEachChild(node, visitar);
  };
  visitar(sourceFile);
});

/* ── Fase 2: análise ──────────────────────────────────────────── */

const memo = new Map();

/** Função é "transacional" se todas as suas chamadas estão em transação. */
function funcaoEhTransacional(fn, pilha = new Set()) {
  const nome = nomeDaFuncao(fn);
  if (!nome) return false;
  if (memo.has(nome)) return memo.get(nome);
  if (pilha.has(nome)) return false;
  pilha.add(nome);

  const chamadas = chamadasGlobais.get(nome) ?? [];
  if (chamadas.length === 0) {
    memo.set(nome, false);
    pilha.delete(nome);
    return false;
  }

  let todasDentro = true;
  for (const { node } of chamadas) {
    if (dentroDeTransacao(node)) continue;
    const container = funcaoContenedora(node);
    if (
      container &&
      temParametroTransacao(container) &&
      funcaoEhTransacional(container, pilha)
    ) {
      continue;
    }
    todasDentro = false;
    break;
  }

  pilha.delete(nome);
  memo.set(nome, todasDentro);
  return todasDentro;
}

const violacoes = [];

sourceFiles.forEach((sourceFile) => {
  const visitar = (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (
        ts.isPropertyAccessExpression(expr) &&
        METODOS_ESCRITA.has(expr.name.text) &&
        !dentroDeTransacao(node)
      ) {
        const container = funcaoContenedora(node);
        const okPorFuncao =
          container &&
          temParametroTransacao(container) &&
          funcaoEhTransacional(container);
        if (!okPorFuncao) {
          const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
          violacoes.push({
            arquivo: path.relative(process.cwd(), sourceFile.fileName),
            linha: pos.line + 1,
            metodo: expr.name.text,
          });
        }
      }
    }
    ts.forEachChild(node, visitar);
  };
  visitar(sourceFile);
});

if (violacoes.length > 0) {
  console.error('✖ Escritas fora de withTransaction:');
  for (const v of violacoes) {
    console.error(`  ${v.arquivo}:${v.linha} — .${v.metodo}()`);
  }
  console.error(
    `\n${violacoes.length} violação(ões). Toda escrita deve estar em withTransaction.`
  );
  process.exit(1);
}

console.log(
  `✔ lint:transactions — ${sourceFiles.length} arquivos verificados, 0 violações.`
);
