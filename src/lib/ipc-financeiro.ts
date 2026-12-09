/**
 * Cliente IPC do Financeiro (Spec 05).
 *
 * Fica em arquivo próprio para não misturar com os canais do PDV/alertas:
 * a tela da Gestão usa só estes.
 */

import {
  IPC_GESTAO,
  type GestaoSalvarFinanceiroReq,
  type GestaoQuitarFinanceiroReq,
  type StatusFinanceiro,
} from '../ipc-contract';
import type { Expense } from '../types';
import { call } from './ipc-client';

export const ipcFinanceiro = {
  /** Lista contas (filtro opcional por tipo e status). */
  listar: (req?: { tipo?: 'PAGAR' | 'RECEBER'; status?: StatusFinanceiro }) =>
    call(IPC_GESTAO.financeiroListar, req),
  /** Lança uma conta nova. */
  salvar: (req: GestaoSalvarFinanceiroReq) => call(IPC_GESTAO.financeiroSalvar, req),
  /** Quita uma conta (idempotente pela chave). */
  quitar: (req: GestaoQuitarFinanceiroReq) => call(IPC_GESTAO.financeiroQuitar, req),
  /** Cancela uma conta (destrutivo — confirmar em modal). */
  cancelar: (req: { id: string; motivo: string; ator: string }) =>
    call(IPC_GESTAO.financeiroCancelar, req),
  /** Cards do dashboard. */
  resumo: () => call(IPC_GESTAO.financeiroResumo),
  /** Movimentações dos próximos N dias (padrão 7). */
  proximas: (req?: { dias?: number }) => call(IPC_GESTAO.financeiroProximas, req),
};

export type { Expense };
