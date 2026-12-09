/**
 * Fila do WhatsApp (Spec 04 §4).
 *
 * Mostra as mensagens enfileiradas (offline-first) com o estado de cada uma:
 * PENDENTE → ENVIANDO → ENVIADO | FALHA | CANCELADO.
 *
 * No provider MANUAL (padrão), o item **não** se marca como enviado sozinho:
 * o dono abre o WhatsApp (link wa.me) e confirma com "Marcar como enviado".
 */

import React from 'react';
import {
  MessageCircle,
  ExternalLink,
  CheckCircle2,
  RefreshCw,
  Clock,
  AlertTriangle,
  Send,
} from 'lucide-react';
import type { StatusOutbox } from '../../../ipc-contract';
import type { WhatsAppOutboxItem } from '../../../types';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaOutboxProps {
  itens: WhatsAppOutboxItem[];
  ocupado: boolean;
  erro?: string;
  /** true quando o provider manual está ativo (exige confirmação). */
  manual: boolean;
  aoAbrirWhatsapp: (item: WhatsAppOutboxItem) => void;
  aoMarcarEnviado: (item: WhatsAppOutboxItem) => void;
  aoReenviar: (item: WhatsAppOutboxItem) => void;
  aoAtualizar: () => void;
  aoAbrirConfig: () => void;
}

const ESTADO_TEXTO: Record<StatusOutbox, string> = {
  PENDENTE: 'Na fila',
  ENVIANDO: 'Enviando',
  ENVIADO: 'Enviado',
  FALHA: 'Falhou',
  CANCELADO: 'Cancelado',
};

const ESTADO_CLASSE: Record<StatusOutbox, string> = {
  PENDENTE: 'bg-sky-100 text-sky-900 border-sky-300',
  ENVIANDO: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  ENVIADO: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  FALHA: 'bg-red-100 text-red-900 border-red-300',
  CANCELADO: 'bg-slate-100 text-slate-700 border-slate-300',
};

function IconeEstado({ status }: { status: StatusOutbox }) {
  if (status === 'ENVIADO') return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
  if (status === 'FALHA') return <AlertTriangle className="h-4 w-4" aria-hidden="true" />;
  if (status === 'ENVIANDO') return <Send className="h-4 w-4" aria-hidden="true" />;
  return <Clock className="h-4 w-4" aria-hidden="true" />;
}

function dataHoraBR(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR');
}

export const TelaOutbox: React.FC<TelaOutboxProps> = ({
  itens,
  ocupado,
  erro,
  manual,
  aoAbrirWhatsapp,
  aoMarcarEnviado,
  aoReenviar,
  aoAtualizar,
  aoAbrirConfig,
}) => {
  const pendentes = itens.filter((i) => i.status === 'PENDENTE' || i.status === 'ENVIANDO');
  const falhas = itens.filter((i) => i.status === 'FALHA');
  const enviados = itens.filter((i) => i.status === 'ENVIADO');

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Fila do WhatsApp</h1>
          <p className="text-[17px] text-slate-600">
            {pendentes.length} na fila · {falhas.length} com falha · {enviados.length} enviado(s).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Botao onClick={aoAtualizar} disabled={ocupado} data-testid="outbox-atualizar">
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            Atualizar
          </Botao>
          <Botao variante="primario" onClick={aoAbrirConfig} data-testid="outbox-abrir-config">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
            Configurar WhatsApp
          </Botao>
        </div>
      </header>

      {manual && (
        <Banner
          tom="info"
          titulo="Envio manual"
          mensagem="Sem a Cloud API configurada, cada mensagem é aberta no WhatsApp por você. O item só vira “Enviado” depois da sua confirmação."
        />
      )}

      {erro && (
        <Banner titulo="Não foi possível concluir" mensagem={erro} tom="erro" onFechar={() => undefined} />
      )}

      {itens.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-[18px] text-slate-500">
          Nenhuma mensagem na fila. Os alertas aparecem aqui assim que forem gerados.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="outbox-lista">
          {itens.map((item) => {
            const podeMarcar = manual && (item.status === 'PENDENTE' || item.status === 'FALHA');
            const podeAbrir = item.status === 'PENDENTE' || item.status === 'FALHA';
            return (
              <li
                key={item.id}
                data-testid="outbox-item"
                data-status={item.status}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start gap-3">
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[15px] font-bold ${ESTADO_CLASSE[item.status]}`}
                  >
                    <IconeEstado status={item.status} />
                    {ESTADO_TEXTO[item.status]}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="text-[18px] leading-snug text-slate-900">{item.mensagem}</p>
                    <p className="mt-1 text-[15px] text-slate-500">
                      Para {item.telefone} · criado em {dataHoraBR(item.criadoEm)}
                      {item.tentativas > 0 && ` · ${item.tentativas} tentativa(s)`}
                    </p>
                    {item.ultimoErro && (
                      <p className="mt-1 text-[15px] font-medium text-red-700">{item.ultimoErro}</p>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {podeAbrir && (
                    <Botao
                      variante="primario"
                      onClick={() => aoAbrirWhatsapp(item)}
                      disabled={ocupado}
                      data-testid="outbox-abrir"
                    >
                      <ExternalLink className="h-5 w-5" aria-hidden="true" />
                      Abrir WhatsApp
                    </Botao>
                  )}
                  {podeMarcar && (
                    <Botao
                      onClick={() => aoMarcarEnviado(item)}
                      disabled={ocupado}
                      data-testid="outbox-marcar-enviado"
                    >
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      Marcar como enviado
                    </Botao>
                  )}
                  {item.status === 'FALHA' && (
                    <Botao
                      onClick={() => aoReenviar(item)}
                      disabled={ocupado}
                      data-testid="outbox-reenviar"
                    >
                      <RefreshCw className="h-5 w-5" aria-hidden="true" />
                      Reenviar
                    </Botao>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
