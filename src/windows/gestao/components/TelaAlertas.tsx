/**
 * Tela de Alertas (Spec 04 §3).
 *
 * Dois blocos:
 * - "Vencendo (D-N)" — lotes com validade próxima (e já vencidos).
 * - "Estoque baixo"  — produtos no ou abaixo do mínimo.
 *
 * Acessibilidade: cor + ícone + texto (nunca só cor), fonte ≥ 16px,
 * alvos ≥ 44px, erros em banner (sem `alert()` nativo).
 */

import React from 'react';
import {
  AlertTriangle,
  CalendarClock,
  PackageX,
  CheckCircle2,
  MessageCircle,
  RefreshCw,
  ShoppingCart,
} from 'lucide-react';
import type { AlertaListado } from '../../../ipc-contract';
import { formatGramas } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaAlertasProps {
  alertas: AlertaListado[];
  /** true enquanto uma ação está em andamento (desabilita os botões). */
  ocupado: boolean;
  /** Mensagem de erro (banner) — string vazia = sem erro. */
  erro?: string;
  /** Abre a tela de Configurações (WhatsApp). */
  aoAbrirConfig: () => void;
  /** Marca o alerta como visto. */
  aoResolver: (alerta: AlertaListado) => void;
  /** Enfileira uma mensagem de WhatsApp para o alerta. */
  aoEnviarWhatsapp: (alerta: AlertaListado) => void;
  /** Reavalia os alertas agora. */
  aoReavaliar: () => void;
  /** Abre a fila do WhatsApp. */
  aoAbrirFila: () => void;
}

function descricaoValidade(alerta: AlertaListado): string {
  if (alerta.tipo === 'VALIDADE_VENCIDA') {
    return `Vencido em ${alerta.validade ?? '—'}`;
  }
  const dias = alerta.dias ?? 0;
  if (dias === 0) return 'Vence hoje';
  if (dias === 1) return 'Vence amanhã';
  return `Vence em ${dias} dia(s)`;
}

function textoQuantidade(alerta: AlertaListado): string {
  return alerta.tipoVenda === 'G'
    ? formatGramas(alerta.quantidade)
    : `${alerta.quantidade} un`;
}

function CartaoAlerta({
  alerta,
  ocupado,
  aoResolver,
  aoEnviarWhatsapp,
}: {
  alerta: AlertaListado;
  ocupado: boolean;
  aoResolver: (alerta: AlertaListado) => void;
  aoEnviarWhatsapp: (alerta: AlertaListado) => void;
}) {
  const vencido = alerta.tipo === 'VALIDADE_VENCIDA';
  const estoqueBaixo = alerta.tipo === 'ESTOQUE_BAIXO';
  const Icon = estoqueBaixo ? PackageX : vencido ? AlertTriangle : CalendarClock;

  const tom = vencido
    ? 'border-red-300 bg-red-50'
    : estoqueBaixo
      ? 'border-amber-300 bg-amber-50'
      : 'border-orange-300 bg-orange-50';

  const tomIcon = vencido
    ? 'bg-red-600 text-white'
    : estoqueBaixo
      ? 'bg-amber-600 text-white'
      : 'bg-orange-600 text-white';

  return (
    <li
      data-testid="alerta-item"
      data-tipo={alerta.tipo}
      data-dedupe={alerta.dedupeKey}
      className={`rounded-2xl border-2 p-4 ${tom} ${alerta.resolvido ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${tomIcon}`}
          aria-hidden="true"
        >
          <Icon className="h-6 w-6" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-[20px] font-bold leading-tight text-slate-900">
            {alerta.produtoNome}
          </p>

          <p className="mt-1 text-[17px] leading-snug text-slate-800">
            {estoqueBaixo ? (
              <>
                <span className="font-semibold">Estoque baixo:</span> {textoQuantidade(alerta)}
                {typeof alerta.quantidadeMinima === 'number' && (
                  <> (mínimo {alerta.tipoVenda === 'G' ? formatGramas(alerta.quantidadeMinima) : `${alerta.quantidadeMinima} un`})</>
                )}
              </>
            ) : (
              <>
                <span className="font-semibold">{descricaoValidade(alerta)}</span>
                {alerta.lote && <> · Lote {alerta.lote}</>}
                {alerta.validade && <> · {alerta.validade.split('-').reverse().join('/')}</>}
                {' · Restam '}
                {textoQuantidade(alerta)}
              </>
            )}
          </p>

          {alerta.resolvido && (
            <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white/70 px-2 py-1 text-[16px] font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Resolvido hoje
            </p>
          )}
        </div>
      </div>

      {!alerta.resolvido && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Botao
            variante="secundario"
            onClick={() => aoResolver(alerta)}
            disabled={ocupado}
            data-testid="alerta-resolver"
          >
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            Resolver
          </Botao>
          <Botao
            variante="primario"
            onClick={() => aoEnviarWhatsapp(alerta)}
            disabled={ocupado}
            data-testid="alerta-enviar-whatsapp"
          >
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
            Enviar WhatsApp
          </Botao>
        </div>
      )}
    </li>
  );
}

function Bloco({
  titulo,
  descricao,
  icone,
  alertas,
  ocupado,
  vazio,
  aoResolver,
  aoEnviarWhatsapp,
}: {
  titulo: string;
  descricao: string;
  icone: React.ReactNode;
  alertas: AlertaListado[];
  ocupado: boolean;
  vazio: string;
  aoResolver: (alerta: AlertaListado) => void;
  aoEnviarWhatsapp: (alerta: AlertaListado) => void;
}) {
  return (
    <section
      data-testid="alertas-bloco"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <header className="mb-4 flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-900 text-white" aria-hidden="true">
          {icone}
        </span>
        <div>
          <h2 className="text-[22px] font-bold leading-tight text-slate-900">{titulo}</h2>
          <p className="text-[16px] leading-snug text-slate-600">{descricao}</p>
        </div>
        <span className="ml-auto rounded-xl bg-slate-100 px-3 py-1 text-[18px] font-bold tabular-nums text-slate-800">
          {alertas.length}
        </span>
      </header>

      {alertas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-[17px] text-slate-500">
          {vazio}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {alertas.map((alerta) => (
            <CartaoAlerta
              key={alerta.dedupeKey}
              alerta={alerta}
              ocupado={ocupado}
              aoResolver={aoResolver}
              aoEnviarWhatsapp={aoEnviarWhatsapp}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export const TelaAlertas: React.FC<TelaAlertasProps> = ({
  alertas,
  ocupado,
  erro,
  aoAbrirConfig,
  aoResolver,
  aoEnviarWhatsapp,
  aoReavaliar,
  aoAbrirFila,
}) => {
  const vencendo = alertas.filter(
    (a) => a.tipo === 'VALIDADE_PROXIMA' || a.tipo === 'VALIDADE_VENCIDA'
  );
  const estoqueBaixo = alertas.filter((a) => a.tipo === 'ESTOQUE_BAIXO');

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Alertas</h1>
          <p className="text-[17px] text-slate-600">
            {alertas.length} alerta(s) pendente(s) — validade e estoque baixo.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Botao onClick={aoReavaliar} disabled={ocupado} data-testid="alertas-reavaliar">
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            Reavaliar agora
          </Botao>
          <Botao onClick={aoAbrirFila} data-testid="alertas-abrir-fila">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
            Fila do WhatsApp
          </Botao>
          <Botao variante="primario" onClick={aoAbrirConfig} data-testid="alertas-abrir-config">
            <ShoppingCart className="h-5 w-5" aria-hidden="true" />
            Configurar WhatsApp
          </Botao>
        </div>
      </header>

      {erro && (
        <Banner
          titulo="Não foi possível concluir"
          mensagem={erro}
          tom="erro"
          onFechar={() => undefined}
        />
      )}

      <Bloco
        titulo="Vencendo (D-N)"
        descricao="Lotes que vencem dentro da janela configurada (padrão: 7 dias)."
        icone={<CalendarClock className="h-5 w-5" />}
        alertas={vencendo}
        ocupado={ocupado}
        vazio="Nenhum lote vencendo. Tudo certo por aqui."
        aoResolver={aoResolver}
        aoEnviarWhatsapp={aoEnviarWhatsapp}
      />

      <Bloco
        titulo="Estoque baixo"
        descricao="Produtos no ou abaixo do estoque mínimo."
        icone={<PackageX className="h-5 w-5" />}
        alertas={estoqueBaixo}
        ocupado={ocupado}
        vazio="Nenhum produto com estoque baixo."
        aoResolver={aoResolver}
        aoEnviarWhatsapp={aoEnviarWhatsapp}
      />
    </div>
  );
};
