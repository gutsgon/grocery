/**
 * Empório — Janela Gestão (Spec 04: Alertas + Fila WhatsApp; Spec 05: Dashboard/Financeiro).
 *
 * Navegação por hash (`#/alertas`, `#/fila`, `#/config`) para que o badge do
 * PDV possa abrir a tela certa. A tela de Alertas mostra validade e estoque
 * baixo; a fila do WhatsApp mostra as mensagens enfileiradas (offline-first).
 */

import React from 'react';
import {
  Layout,
  Package,
  ShieldAlert,
  Truck,
  BarChart3,
  Settings,
  MessageCircle,
} from 'lucide-react';
import type {
  AlertaListado,
  GestaoWhatsappStatus,
  StatusOutbox,
} from '../../ipc-contract';
import type { ShopSettings, WhatsAppOutboxItem } from '../../types';
import { ipcGestao, ouvirDataChanged, ouvirNavegar } from '../../lib/ipc-client';
import { mensagemErro } from '../../lib/erros';
import { TelaAlertas } from './components/TelaAlertas';
import { TelaOutbox } from './components/TelaOutbox';
import { TelaConfiguracoes } from './components/TelaConfiguracoes';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: Layout },
  { id: 'produtos', label: 'Catálogo', icon: Package },
  { id: 'lotes', label: 'Lotes & Validade', icon: ShieldAlert },
  { id: 'estoque', label: 'Entrada de Estoque', icon: Truck },
  { id: 'alertas', label: 'Alertas', icon: ShieldAlert },
  { id: 'fila', label: 'Fila WhatsApp', icon: MessageCircle },
  { id: 'financeiro', label: 'Financeiro', icon: BarChart3 },
  { id: 'config', label: 'Configurações', icon: Settings },
] as const;

type Rota = (typeof NAV)[number]['id'];

const ROTAS_VALIDAS = new Set<string>(NAV.map((n) => n.id));

function rotaDoHash(): Rota {
  const bruto = window.location.hash.replace(/^#\/?/, '').trim();
  return ROTAS_VALIDAS.has(bruto) ? (bruto as Rota) : 'dashboard';
}

function EmBreve({ titulo, descricao }: { titulo: string; descricao: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
      <h1 className="text-[24px] font-bold text-slate-800">{titulo}</h1>
      <p className="mx-auto mt-2 max-w-xl text-[17px] text-slate-500">{descricao}</p>
    </div>
  );
}

export const AppGestao: React.FC = () => {
  const [rota, setRota] = React.useState<Rota>(() => rotaDoHash());

  const [alertas, setAlertas] = React.useState<AlertaListado[]>([]);
  const [outbox, setOutbox] = React.useState<WhatsAppOutboxItem[]>([]);
  const [status, setStatus] = React.useState<GestaoWhatsappStatus | undefined>(undefined);
  const [config, setConfig] = React.useState<ShopSettings | undefined>(undefined);
  const [ocupado, setOcupado] = React.useState(false);
  const [erro, setErro] = React.useState('');
  const [aviso, setAviso] = React.useState('');

  /* ── Navegação ───────────────────────────────────────────────── */

  React.useEffect(() => {
    const aoMudarHash = () => setRota(rotaDoHash());
    window.addEventListener('hashchange', aoMudarHash);
    return () => window.removeEventListener('hashchange', aoMudarHash);
  }, []);

  // Rota inicial:?rota=alertas (o main abre a Gestão já na tela pedida).
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inicial = params.get('rota');
    if (inicial && ROTAS_VALIDAS.has(inicial)) {
      window.location.hash = `#/${inicial}`;
      setRota(inicial as Rota);
    }
  }, []);

  React.useEffect(() => {
    return ouvirNavegar((destino) => {
      const limpo = destino.replace(/^#\/?/, '');
      if (!ROTAS_VALIDAS.has(limpo)) return;
      window.location.hash = `#/${limpo}`;
      setRota(limpo as Rota);
    });
  }, []);

  function navegar(destino: Rota) {
    window.location.hash = `#/${destino}`;
    setRota(destino);
  }

  /* ── Dados ───────────────────────────────────────────────────── */

  const carregarAlertas = React.useCallback(async () => {
    const resultado = await ipcGestao.alertasListar();
    if (resultado.ok) setAlertas(resultado.data);
    else setErro(mensagemErro(resultado.error));
  }, []);

  const carregarOutbox = React.useCallback(async (filtro?: { status?: StatusOutbox }) => {
    const resultado = await ipcGestao.outboxListar(filtro);
    if (resultado.ok) setOutbox(resultado.data);
    else setErro(mensagemErro(resultado.error));
  }, []);

  const carregarStatus = React.useCallback(async () => {
    const [resultado, resultadoConfig] = await Promise.all([
      ipcGestao.whatsappStatus(),
      ipcGestao.configLer(),
    ]);
    if (resultado.ok) setStatus(resultado.data);
    else setErro(mensagemErro(resultado.error));
    if (resultadoConfig.ok) setConfig(resultadoConfig.data);
  }, []);

  React.useEffect(() => {
    void carregarAlertas();
    void carregarOutbox();
    void carregarStatus();
  }, [carregarAlertas, carregarOutbox, carregarStatus]);

  React.useEffect(() => {
    return ouvirDataChanged((entities) => {
      if (entities.includes('alertas') || entities.includes('lotes') || entities.includes('produtos')) {
        void carregarAlertas();
      }
      if (entities.includes('outbox')) {
        void carregarOutbox();
      }
      if (entities.includes('config')) {
        void carregarStatus();
      }
    });
  }, [carregarAlertas, carregarOutbox, carregarStatus]);

  /* ── Ações ───────────────────────────────────────────────────── */

  async function reavaliar() {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.alertasGerar();
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await Promise.all([carregarAlertas(), carregarOutbox()]);
    } finally {
      setOcupado(false);
    }
  }

  async function resolver(alerta: AlertaListado) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.alertasResolver({
        dedupeKey: alerta.dedupeKey,
        ato: 'DISPENSAR',
        ator: 'Dono',
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarAlertas();
    } finally {
      setOcupado(false);
    }
  }

  async function enviarWhatsapp(alerta: AlertaListado) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      // A geração é idempotente por dedupe (1 alerta/produto/lote/dia):
      // clicar de novo não duplica a mensagem.
      const resultado = await ipcGestao.alertasGerar();
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await Promise.all([carregarAlertas(), carregarOutbox(), carregarStatus()]);
      navegar('fila');
    } finally {
      setOcupado(false);
    }
  }

  async function abrirWhatsapp(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxAbrirWhatsapp({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setAviso('O WhatsApp foi aberto no navegador. Marque como enviado depois de enviar.');
    } finally {
      setOcupado(false);
    }
  }

  async function marcarEnviado(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxMarcarEnviado({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarOutbox();
    } finally {
      setOcupado(false);
    }
  }

  async function reenviar(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxReenviar({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarOutbox();
    } finally {
      setOcupado(false);
    }
  }

  async function salvarWhatsapp(dados: {
    telefone: string;
    ativo: boolean;
    token: string;
    phoneNumberId: string;
  }) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const resultado = await ipcGestao.whatsappSalvar({
        telefone: dados.telefone || undefined,
        ativo: dados.ativo,
        token: dados.token || undefined,
        phoneNumberId: dados.phoneNumberId || undefined,
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setStatus(resultado.data);
      setAviso('Configuração do WhatsApp salva.');
    } finally {
      setOcupado(false);
    }
  }

  async function salvarAlertas(dados: {
    alertaValidadeDiasPadrao: number;
    estoqueBaixoPadrao: number;
  }) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const resultado = await ipcGestao.configSalvar({
        nomeLoja: config?.nomeLoja ?? 'Empório',
        alertaValidadeDiasPadrao: dados.alertaValidadeDiasPadrao,
        estoqueBaixoPadrao: dados.estoqueBaixoPadrao,
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setConfig(resultado.data);
      setAviso('Regra de alertas salva.');
      await carregarAlertas();
    } finally {
      setOcupado(false);
    }
  }

  /* ── Render ──────────────────────────────────────────────────── */

  const manual = status?.provider !== 'CLOUD_API';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 font-sans text-slate-900 antialiased">
      <aside className="flex h-full w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-6">
          <h2 className="text-[20px] font-bold tracking-tight">Empório</h2>
          <p className="mt-1 text-[15px] text-slate-500">Gestão</p>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-4">
          {NAV.map((item) => {
            const Icon = item.icon;
            const ativo = rota === item.id;
            const contagem = item.id === 'alertas' ? alertas.length : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navegar(item.id)}
                data-testid={`nav-${item.id}`}
                aria-current={ativo ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-[17px] font-medium transition focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
                  ativo
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className={`h-5 w-5 ${ativo ? 'text-white' : 'text-slate-400'}`} aria-hidden="true" />
                <span className="flex-1 text-left">{item.label}</span>
                {contagem > 0 && (
                  <span
                    className={`rounded-lg px-2 py-0.5 text-[15px] font-bold tabular-nums ${
                      ativo ? 'bg-white text-emerald-800' : 'bg-amber-200 text-amber-900'
                    }`}
                  >
                    {contagem}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-[14px] text-slate-500">
          Empório • v1.0 • PT-BR / R$
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto p-8">
        {rota === 'alertas' && (
          <TelaAlertas
            alertas={alertas}
            ocupado={ocupado}
            erro={erro || undefined}
            aoAbrirConfig={() => navegar('config')}
            aoResolver={(alerta) => void resolver(alerta)}
            aoEnviarWhatsapp={(alerta) => void enviarWhatsapp(alerta)}
            aoReavaliar={() => void reavaliar()}
            aoAbrirFila={() => navegar('fila')}
          />
        )}

        {rota === 'fila' && (
          <TelaOutbox
            itens={outbox}
            ocupado={ocupado}
            erro={erro || undefined}
            manual={manual}
            aoAbrirWhatsapp={(item) => void abrirWhatsapp(item)}
            aoMarcarEnviado={(item) => void marcarEnviado(item)}
            aoReenviar={(item) => void reenviar(item)}
            aoAtualizar={() => void carregarOutbox()}
            aoAbrirConfig={() => navegar('config')}
          />
        )}

        {rota === 'config' && (
          <TelaConfiguracoes
            status={status}
            config={config}
            ocupado={ocupado}
            erro={erro || undefined}
            aviso={aviso || undefined}
            aoSalvarWhatsapp={(dados) => void salvarWhatsapp(dados)}
            aoSalvarAlertas={(dados) => void salvarAlertas(dados)}
          />
        )}

        {rota === 'dashboard' && (
          <EmBreve
            titulo="Dashboard"
            descricao="A visão rápida do dinheiro do empório chega na Spec 05."
          />
        )}
        {rota === 'produtos' && (
          <EmBreve titulo="Catálogo" descricao="O catálogo completo chega na Spec 05." />
        )}
        {rota === 'lotes' && (
          <EmBreve
            titulo="Lotes & Validade"
            descricao="A gestão de lotes por produto chega na Spec 05."
          />
        )}
        {rota === 'estoque' && (
          <EmBreve
            titulo="Entrada de Estoque"
            descricao="A entrada de estoque por lote chega na Spec 05."
          />
        )}
        {rota === 'financeiro' && (
          <EmBreve
            titulo="Financeiro"
            descricao="Contas a pagar e a receber chegam na Spec 05."
          />
        )}
      </main>
    </div>
  );
};
