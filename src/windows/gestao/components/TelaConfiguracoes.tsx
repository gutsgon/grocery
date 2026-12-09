/**
 * Configurações da Gestão (Spec 04 §5 e §7).
 *
 * Duas seções:
 * 1. WhatsApp — telefone E.164, liga/desliga, token da Cloud API (mascarado;
 *    o token NUNCA volta do main — a tela só mostra se está configurado).
 * 2. Alertas — janela padrão de validade (dias) e estoque baixo padrão.
 *    Por produto o override fica no catálogo (Spec 05).
 */

import React from 'react';
import {
  MessageCircle,
  Save,
  ShieldCheck,
  Wifi,
  WifiOff,
  BellRing,
} from 'lucide-react';
import type { GestaoWhatsappStatus } from '../../../ipc-contract';
import type { ShopSettings } from '../../../types';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaConfiguracoesProps {
  status?: GestaoWhatsappStatus;
  config?: ShopSettings;
  ocupado: boolean;
  erro?: string;
  aviso?: string;
  aoSalvarWhatsapp: (dados: {
    telefone: string;
    ativo: boolean;
    token: string;
    phoneNumberId: string;
  }) => void;
  aoSalvarAlertas: (dados: {
    alertaValidadeDiasPadrao: number;
    estoqueBaixoPadrao: number;
  }) => void;
}

function telefoneValido(valor: string): boolean {
  // E.164: sinal de +, só dígitos, 8 a 15 dígitos.
  return /^\+[1-9]\d{7,14}$/.test(valor.trim());
}

export const TelaConfiguracoes: React.FC<TelaConfiguracoesProps> = ({
  status,
  config,
  ocupado,
  erro,
  aviso,
  aoSalvarWhatsapp,
  aoSalvarAlertas,
}) => {
  const [telefone, setTelefone] = React.useState('');
  const [ativo, setAtivo] = React.useState(false);
  const [token, setToken] = React.useState('');
  const [phoneNumberId, setPhoneNumberId] = React.useState('');
  const [erroLocal, setErroLocal] = React.useState('');

  const [diasValidade, setDiasValidade] = React.useState(7);
  const [estoqueBaixo, setEstoqueBaixo] = React.useState(5);

  React.useEffect(() => {
    if (!status) return;
    setTelefone(status.telefone ?? '');
    setAtivo(status.ativo);
    setPhoneNumberId(status.phoneNumberId ?? '');
    // O token nunca chega aqui: o campo fica vazio e vazio = manter.
    setToken('');
  }, [status]);

  React.useEffect(() => {
    if (!config) return;
    setDiasValidade(config.alertaValidadeDiasPadrao);
    setEstoqueBaixo(config.estoqueBaixoPadrao);
  }, [config]);

  const telefoneOk = telefoneValido(telefone);
  const podeSalvarWhatsapp = !ocupado && (telefoneOk || telefone.trim() === '');

  function enviarWhatsapp() {
    if (telefone.trim() !== '' && !telefoneOk) {
      setErroLocal('Telefone inválido. Use o formato E.164, por exemplo +5511999999999.');
      return;
    }
    setErroLocal('');
    aoSalvarWhatsapp({
      telefone: telefone.trim(),
      ativo,
      token: token.trim(),
      phoneNumberId: phoneNumberId.trim(),
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">Configurações</h1>
        <p className="text-[17px] text-slate-600">
          Os alertas são enfileirados localmente e enviados quando houver rede — nada se perde offline.
        </p>
      </header>

      {status && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div
            data-testid="whatsapp-estado-rede"
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-[15px] font-semibold uppercase tracking-wide text-slate-500">Rede</p>
            <p className="mt-1 flex items-center gap-2 text-[20px] font-bold text-slate-900">
              {status.online ? (
                <>
                  <Wifi className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                  Online
                </>
              ) : (
                <>
                  <WifiOff className="h-5 w-5 text-amber-600" aria-hidden="true" />
                  Offline
                </>
              )}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-[15px] font-semibold uppercase tracking-wide text-slate-500">Envio</p>
            <p className="mt-1 text-[20px] font-bold text-slate-900">
              {status.ativo ? 'Ativado' : 'Desativado'}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-[15px] font-semibold uppercase tracking-wide text-slate-500">Modo</p>
            <p className="mt-1 text-[20px] font-bold text-slate-900">
              {status.provider === 'CLOUD_API' ? 'Cloud API (automático)' : 'Manual'}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-[15px] font-semibold uppercase tracking-wide text-slate-500">Fila</p>
            <p className="mt-1 text-[20px] font-bold tabular-nums text-slate-900">
              {status.pendentes} pendente(s) · {status.falhas} falha(s)
            </p>
          </div>
        </div>
      )}

      {erro && <Banner titulo="Não foi possível salvar" mensagem={erro} tom="erro" onFechar={() => undefined} />}
      {aviso && <Banner tom="aviso" titulo="Atenção" mensagem={aviso} onFechar={() => undefined} />}
      {erroLocal && (
        <Banner titulo="Telefone inválido" mensagem={erroLocal} tom="erro" onFechar={() => setErroLocal('')} />
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <MessageCircle className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          WhatsApp
        </h2>
        <p className="mt-1 text-[16px] text-slate-600">
          O token fica no banco local do app e nunca é exibido.
        </p>

        <div className="mt-4 flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Telefone da loja (E.164)</span>
            <input
              type="tel"
              value={telefone}
              onChange={(e) => setTelefone(e.target.value)}
              placeholder="+5511999999999"
              data-testid="whatsapp-telefone"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            <span className="text-[15px] text-slate-500">Exemplo: +5511999999999</span>
          </label>

          <label className="flex items-center gap-3 rounded-xl border-2 border-slate-200 px-4 py-3">
            <input
              type="checkbox"
              checked={ativo}
              onChange={(e) => setAtivo(e.target.checked)}
              data-testid="whatsapp-ativo"
              className="h-6 w-6"
            />
            <span className="text-[18px] font-semibold text-slate-800">
              Ativar envio de alertas por WhatsApp
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">
              Token da Cloud API {status?.tokenConfigurado ? '(•••• — já configurado)' : ''}
            </span>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={status?.tokenConfigurado ? 'Deixe em branco para manter' : 'Token da Meta'}
              autoComplete="off"
              data-testid="whatsapp-token"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            <span className="text-[15px] text-slate-500">
              Sem token, o envio é manual: você abre o WhatsApp e confirma.
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Phone Number ID (Meta)</span>
            <input
              type="text"
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder="123456789012345"
              data-testid="whatsapp-phone-number-id"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <Botao
              variante="primario"
              tamanho="lg"
              onClick={enviarWhatsapp}
              disabled={!podeSalvarWhatsapp}
              data-testid="whatsapp-salvar"
            >
              <Save className="h-5 w-5" aria-hidden="true" />
              Salvar WhatsApp
            </Botao>
            <span className="inline-flex items-center gap-2 text-[16px] text-slate-600">
              <ShieldCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              Segredo guardado no seu computador, nunca enviado ao navegador.
            </span>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <BellRing className="h-6 w-6 text-amber-600" aria-hidden="true" />
          Alertas
        </h2>
        <p className="mt-1 text-[16px] text-slate-600">
          Vale para todos os produtos. Um produto pode ter o seu próprio prazo no catálogo.
        </p>

        <div className="mt-4 flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">
              Avisar de validade com quantos dias de antecedência
            </span>
            <input
              type="number"
              min={0}
              max={365}
              value={diasValidade}
              onChange={(e) => setDiasValidade(Number(e.target.value))}
              data-testid="config-dias-validade"
              className="min-h-[48px] w-40 rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            <span className="text-[15px] text-slate-500">0 = não avisar de validade (padrão: 7)</span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Estoque baixo padrão</span>
            <input
              type="number"
              min={0}
              max={100000}
              value={estoqueBaixo}
              onChange={(e) => setEstoqueBaixo(Number(e.target.value))}
              data-testid="config-estoque-baixo"
              className="min-h-[48px] w-40 rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            <span className="text-[15px] text-slate-500">
              Quantidade mínima padrão (o produto pode ter a sua própria).
            </span>
          </label>

          <Botao
            variante="primario"
            tamanho="lg"
            onClick={() =>
              aoSalvarAlertas({
                alertaValidadeDiasPadrao: Math.max(0, Math.trunc(diasValidade)),
                estoqueBaixoPadrao: Math.max(0, Math.trunc(estoqueBaixo)),
              })
            }
            disabled={ocupado}
            data-testid="config-salvar-alertas"
          >
            <Save className="h-5 w-5" aria-hidden="true" />
            Salvar alertas
          </Botao>
        </div>
      </section>
    </div>
  );
};
