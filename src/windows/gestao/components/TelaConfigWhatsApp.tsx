/**
 * Configuração do WhatsApp (Spec 04 §5).
 *
 * Privacidade: o token da Cloud API NUNCA volta do main — a tela só mostra
 * se está configurado (mascarado com "••••"). Enviar um token em branco
 * mantém o token atual.
 */

import React from 'react';
import { MessageCircle, Save, ShieldCheck, Wifi, WifiOff } from 'lucide-react';
import type { GestaoWhatsappStatus } from '../../../ipc-contract';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaConfigWhatsAppProps {
  status?: GestaoWhatsappStatus;
  ocupado: boolean;
  erro?: string;
  aviso?: string;
  aoSalvar: (dados: {
    telefone: string;
    ativo: boolean;
    token: string;
    phoneNumberId: string;
  }) => void;
}

function telefoneValido(valor: string): boolean {
  // E.164: sinal de +, só dígitos, 8 a 15 dígitos.
  return /^\+[1-9]\d{7,14}$/.test(valor.trim());
}

export const TelaConfigWhatsApp: React.FC<TelaConfigWhatsAppProps> = ({
  status,
  ocupado,
  erro,
  aviso,
  aoSalvar,
}) => {
  const [telefone, setTelefone] = React.useState('');
  const [ativo, setAtivo] = React.useState(false);
  const [token, setToken] = React.useState('');
  const [phoneNumberId, setPhoneNumberId] = React.useState('');
  const [erroLocal, setErroLocal] = React.useState('');

  React.useEffect(() => {
    if (!status) return;
    setTelefone(status.telefone ?? '');
    setAtivo(status.ativo);
    setPhoneNumberId(status.phoneNumberId ?? '');
    // O token nunca chega aqui: o campo fica vazio e vazio = manter.
    setToken('');
  }, [status]);

  const telefoneOk = telefoneValido(telefone);
  const podeSalvar = !ocupado && (telefoneOk || telefone.trim() === '');

  function enviar() {
    if (telefone.trim() !== '' && !telefoneOk) {
      setErroLocal('Telefone inválido. Use o formato E.164, por exemplo +5511999999999.');
      return;
    }
    setErroLocal('');
    aoSalvar({ telefone: telefone.trim(), ativo, token: token.trim(), phoneNumberId: phoneNumberId.trim() });
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">WhatsApp</h1>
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
        <h2 className="text-[22px] font-bold leading-tight text-slate-900">Configuração</h2>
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
              onClick={enviar}
              disabled={!podeSalvar}
              data-testid="whatsapp-salvar"
            >
              <Save className="h-5 w-5" aria-hidden="true" />
              Salvar
            </Botao>
            <span className="inline-flex items-center gap-2 text-[16px] text-slate-600">
              <ShieldCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Segredo guardado no seu computador, nunca enviado ao navegador.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
};
