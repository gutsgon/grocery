/**
 * Modal de lançamento de conta (Spec 05 §2).
 *
 * UX normativo (§3): label visível (não só placeholder), erro textual junto ao
 * campo, foco no primeiro campo inválido, `Enter` salva e `Esc` fecha.
 * Sem `alert()`/`confirm()` nativos.
 */

import React from 'react';
import { Save } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { parseBRL } from '../../../lib/format';
import { hojeLocalISO } from '../../../lib/data-local';

export interface DadosNovaConta {
  tipo: 'PAGAR' | 'RECEBER';
  descricao: string;
  contraparte: string;
  categoria: string;
  valorCentavos: number;
  vencimento: string;
}

export interface ModalNovaContaProps {
  aberto: boolean;
  ocupado: boolean;
  erroServidor?: string;
  aoFechar: () => void;
  aoSalvar: (dados: DadosNovaConta) => void;
}

interface Erros {
  descricao?: string;
  valor?: string;
  vencimento?: string;
}

export const ModalNovaConta: React.FC<ModalNovaContaProps> = ({
  aberto,
  ocupado,
  erroServidor,
  aoFechar,
  aoSalvar,
}) => {
  const [tipo, setTipo] = React.useState<'PAGAR' | 'RECEBER'>('PAGAR');
  const [descricao, setDescricao] = React.useState('');
  const [contraparte, setContraparte] = React.useState('');
  const [categoria, setCategoria] = React.useState('');
  const [valor, setValor] = React.useState('');
  const [vencimento, setVencimento] = React.useState(hojeLocalISO());
  const [erros, setErros] = React.useState<Erros>({});

  const refDescricao = React.useRef<HTMLInputElement | null>(null);
  const refValor = React.useRef<HTMLInputElement | null>(null);
  const refVencimento = React.useRef<HTMLInputElement | null>(null);
  const envioEmAndamento = React.useRef(false);

  // Reabre sempre com o formulário limpo.
  React.useEffect(() => {
    if (!aberto) return;
    setTipo('PAGAR');
    setDescricao('');
    setContraparte('');
    setCategoria('');
    setValor('');
    setVencimento(hojeLocalISO());
    setErros({});
  }, [aberto]);

  function validar(): Erros {
    const novos: Erros = {};
    if (!descricao.trim()) novos.descricao = 'Descreva a conta (obrigatório).';
    const centavos = parseBRL(valor);
    if (centavos === null || centavos <= 0) {
      novos.valor = 'Informe o valor em reais (ex.: 150,00).';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) {
      novos.vencimento = 'Informe a data de vencimento.';
    }
    return novos;
  }

  React.useEffect(() => {
    if (!aberto || !ocupado) envioEmAndamento.current = false;
  }, [aberto, ocupado]);

  function salvar() {
    if (envioEmAndamento.current || ocupado) return;
    const novos = validar();
    setErros(novos);

    const primeiro = novos.descricao
      ? refDescricao.current
      : novos.valor
        ? refValor.current
        : novos.vencimento
          ? refVencimento.current
          : null;
    if (primeiro) {
      primeiro.focus();
      return;
    }

    const centavos = parseBRL(valor);
    if (centavos === null) return;
    envioEmAndamento.current = true;
    aoSalvar({
      tipo,
      descricao: descricao.trim(),
      contraparte: contraparte.trim(),
      categoria: categoria.trim(),
      valorCentavos: centavos,
      vencimento,
    });
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Nova conta"
      descricao="Lance uma conta a pagar ou a receber."
      onFechar={aoFechar}
      largura="md"
      rodape={
        <>
          <Botao onClick={aoFechar} disabled={ocupado}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            type="submit"
            form="form-conta"
            disabled={ocupado}
            data-testid="salvar-conta"
          >
            <Save className="h-5 w-5" aria-hidden="true" />
            Salvar conta
          </Botao>
        </>
      }
    >
      <form
        id="form-conta"
        className="flex flex-col gap-4"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            salvar();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          salvar();
        }}
      >
        {erroServidor && (
          <p
            role="alert"
            data-testid="erro-nova-conta"
            className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
          >
            {erroServidor}
          </p>
        )}

        <fieldset>
          <legend className="text-[17px] font-semibold text-slate-800">Tipo de conta</legend>
          <div className="mt-2 flex gap-3">
            {(['PAGAR', 'RECEBER'] as const).map((valorTipo) => (
              <label
                key={valorTipo}
                className={`flex min-h-[48px] flex-1 cursor-pointer items-center gap-2 rounded-xl border-2 px-4 text-[18px] font-semibold ${
                  tipo === valorTipo
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="tipo-conta"
                  value={valorTipo}
                  checked={tipo === valorTipo}
                  onChange={() => setTipo(valorTipo)}
                  data-testid={`tipo-${valorTipo}`}
                  className="h-5 w-5"
                />
                {valorTipo === 'PAGAR' ? 'A pagar' : 'A receber'}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex flex-col gap-1">
          <span className="text-[17px] font-semibold text-slate-800">Descrição</span>
          <input
            ref={refDescricao}
            type="text"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Ex.: Aluguel da loja"
            data-testid="conta-descricao"
            data-foco-inicial
            aria-invalid={Boolean(erros.descricao)}
            aria-describedby={erros.descricao ? 'erro-descricao' : undefined}
            className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          />
          {erros.descricao && (
            <span id="erro-descricao" className="text-[16px] font-semibold text-red-700">
              {erros.descricao}
            </span>
          )}
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Contraparte</span>
            <input
              type="text"
              value={contraparte}
              onChange={(e) => setContraparte(e.target.value)}
              placeholder="Ex.: Nome de quem"
              data-testid="conta-contraparte"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Categoria</span>
            <input
              type="text"
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              placeholder="Ex.: Aluguel"
              data-testid="conta-categoria"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Valor (R$)</span>
            <input
              ref={refValor}
              type="text"
              inputMode="decimal"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              placeholder="0,00"
              data-testid="conta-valor"
              aria-invalid={Boolean(erros.valor)}
              aria-describedby={erros.valor ? 'erro-valor' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.valor && (
              <span id="erro-valor" className="text-[16px] font-semibold text-red-700">
                {erros.valor}
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Vencimento</span>
            <input
              ref={refVencimento}
              type="date"
              value={vencimento}
              onChange={(e) => setVencimento(e.target.value)}
              data-testid="conta-vencimento"
              aria-invalid={Boolean(erros.vencimento)}
              aria-describedby={erros.vencimento ? 'erro-vencimento' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.vencimento && (
              <span id="erro-vencimento" className="text-[16px] font-semibold text-red-700">
                {erros.vencimento}
              </span>
            )}
          </label>
        </div>

        {/* Enter salva o formulário (o botão é o submit). */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
};
