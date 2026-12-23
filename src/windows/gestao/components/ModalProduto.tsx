/**
 * Modal de cadastro/edição de produto (Spec 05 §3).
 *
 * UX normativo: label visível (não só placeholder), erro textual junto ao
 * campo, foco no primeiro campo inválido, `Enter` salva e `Esc` fecha.
 * Sem `alert()`/`confirm()` nativos.
 *
 * Os valores monetários são digitados em reais e convertidos para centavos
 * pelo renderer apenas para PREENCHER o formulário — o servidor valida e
 * recalcula tudo de novo ao salvar (fonte da verdade = main).
 */

import React from 'react';
import { Save } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { parseBRL } from '../../../lib/format';
import type { GestaoCategoria } from '../../../ipc-contract';
import type { Product } from '../../../types';

export interface DadosProduto {
  id?: string;
  nome: string;
  codigoBarras: string;
  marcaId?: string;
  plu?: string;
  categoriaId?: string;
  tipoVenda: 'UN' | 'G';
  precoCentavos: number;
  custoCentavos: number;
  estoqueMinimo: number;
  alertaValidadeDias: number;
  estoqueInicial: number;
  ativo: boolean;
}

export interface ModalProdutoProps {
  aberto: boolean;
  /** Produto em edição (undefined = novo cadastro). */
  produto?: Product;
  categorias: GestaoCategoria[];
  marcas: GestaoCategoria[];
  aoCriarCategoria: (nome: string) => Promise<GestaoCategoria>;
  aoCriarMarca: (nome: string) => Promise<GestaoCategoria>;
  ocupado: boolean;
  erroServidor?: string;
  aoFechar: () => void;
  aoSalvar: (dados: DadosProduto) => void;
}

interface Erros {
  nome?: string;
  codigoBarras?: string;
  plu?: string;
  preco?: string;
  estoqueMinimo?: string;
  alertaValidadeDias?: string;
  estoqueInicial?: string;
}

/** Centavos → texto editável em reais ("1200" → "12,00"). */
function centavosParaTexto(centavos: number | undefined): string {
  if (centavos === undefined) return '';
  return (centavos / 100).toFixed(2).replace('.', ',');
}

export const ModalProduto: React.FC<ModalProdutoProps> = ({
  aberto,
  produto,
  categorias,
  marcas,
  aoCriarCategoria,
  aoCriarMarca,
  ocupado,
  erroServidor,
  aoFechar,
  aoSalvar,
}) => {
  const [nome, setNome] = React.useState('');
  const [codigoBarras, setCodigoBarras] = React.useState('');
  const [marcaId, setMarcaId] = React.useState('');
  const [novaMarca, setNovaMarca] = React.useState('');
  const [erroMarca, setErroMarca] = React.useState('');
  const [criandoMarca, setCriandoMarca] = React.useState(false);
  const [plu, setPlu] = React.useState('');
  const [categoriaId, setCategoriaId] = React.useState('');
  const [novaCategoria, setNovaCategoria] = React.useState('');
  const [erroCategoria, setErroCategoria] = React.useState('');
  const [criandoCategoria, setCriandoCategoria] = React.useState(false);
  const [tipoVenda, setTipoVenda] = React.useState<'UN' | 'G'>('UN');
  const [preco, setPreco] = React.useState('');
  const [custo, setCusto] = React.useState('');
  const [estoqueMinimo, setEstoqueMinimo] = React.useState('1');
  const [alertaValidadeDias, setAlertaValidadeDias] = React.useState('0');
  const [estoqueInicial, setEstoqueInicial] = React.useState('0');
  const [ativo, setAtivo] = React.useState(true);
  const [erros, setErros] = React.useState<Erros>({});

  const refNome = React.useRef<HTMLInputElement | null>(null);
  const refCodigoBarras = React.useRef<HTMLInputElement | null>(null);
  const refPlu = React.useRef<HTMLInputElement | null>(null);
  const refPreco = React.useRef<HTMLInputElement | null>(null);
  const refEstoqueMinimo = React.useRef<HTMLInputElement | null>(null);
  const refAlerta = React.useRef<HTMLInputElement | null>(null);
  const refEstoqueInicial = React.useRef<HTMLInputElement | null>(null);

  const edicao = Boolean(produto);

  async function adicionarMarca() {
    setErroMarca('');
    setCriandoMarca(true);
    try {
      const marca = await aoCriarMarca(novaMarca);
      setMarcaId(marca.id);
      setNovaMarca('');
    } catch (error) {
      setErroMarca(error instanceof Error ? error.message : 'Não foi possível criar a marca.');
    } finally {
      setCriandoMarca(false);
    }
  }

  async function adicionarCategoria() {
    setErroCategoria('');
    setCriandoCategoria(true);
    try {
      const categoria = await aoCriarCategoria(novaCategoria);
      setCategoriaId(categoria.id);
      setNovaCategoria('');
    } catch (error) {
      setErroCategoria(error instanceof Error ? error.message : 'Nao foi possivel criar a categoria.');
    } finally {
      setCriandoCategoria(false);
    }
  }

  // Reabre sempre com os dados do produto (ou vazio, para novo cadastro).
  React.useEffect(() => {
    if (!aberto) return;
    setNome(produto?.nome ?? '');
    setCodigoBarras(produto?.codigoBarras ?? '');
    setMarcaId(produto?.marcaId ?? '');
    setPlu(produto?.plu ?? '');
    setCategoriaId(produto?.categoriaId ?? categorias[0]?.id ?? '');
    setTipoVenda(produto?.tipoVenda ?? 'UN');
    setPreco(centavosParaTexto(produto?.precoVendaCentavos));
    setCusto(centavosParaTexto(produto?.custoCentavos));
    setEstoqueMinimo(String(produto?.estoqueMinimo ?? 1));
    setAlertaValidadeDias(String(produto?.alertaValidadeDias ?? 0));
    setEstoqueInicial('0');
    setAtivo(produto?.ativo ?? true);
    setErros({});
    // `categorias` muda só no carregamento inicial; não recarrega o form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, produto]);

  function validar(): Erros {
    const novos: Erros = {};
    if (!nome.trim()) novos.nome = 'Informe o nome do produto.';
    if (tipoVenda === 'UN' && !codigoBarras.trim()) novos.codigoBarras = 'Informe o c?digo de barras.';
    if (tipoVenda === 'G' && !/^\d{1,6}$/.test(plu.trim())) novos.plu = 'Informe um PLU num?rico de 1 a 6 dígitos.';

    const centavos = parseBRL(preco);
    if (centavos === null || centavos < 0) {
      novos.preco = 'Informe o preço de venda (ex.: 12,00).';
    }

    const min = Number(estoqueMinimo);
    if (!Number.isInteger(min) || min < 1) {
      novos.estoqueMinimo = 'Estoque mínimo deve ser um número inteiro >= 0.';
    }

    const alerta = Number(alertaValidadeDias);
    if (!Number.isInteger(alerta) || alerta < 0) {
      novos.alertaValidadeDias = 'Avise de validade deve ser um número inteiro >= 0.';
    }

    // O estoque inicial só vale na criação — na edição o estoque muda por
    // entrada de estoque (ledger), nunca por fora.
    if (!edicao) {
      const inicial = Number(estoqueInicial);
      if (!Number.isInteger(inicial) || inicial < 0) {
        novos.estoqueInicial = 'Estoque inicial deve ser um número inteiro >= 0.';
      } else if (tipoVenda === 'G' && inicial > 0) {
        novos.estoqueInicial = 'Produto vendido por peso deve receber estoque pela tela Entrada de estoque, com lote.';
      }
    }

    return novos;
  }

  function salvar() {
    const novos = validar();
    setErros(novos);

    const primeiro = novos.nome
      ? refNome.current
      : novos.codigoBarras
        ? refCodigoBarras.current
        : novos.plu
          ? refPlu.current
          : novos.preco
          ? refPreco.current
          : novos.estoqueMinimo
            ? refEstoqueMinimo.current
            : novos.alertaValidadeDias
              ? refAlerta.current
              : novos.estoqueInicial
                ? refEstoqueInicial.current
                : null;
    if (primeiro) {
      primeiro.focus();
      return;
    }

    const precoCentavos = parseBRL(preco);
    if (precoCentavos === null) return;
    const custoCentavos = parseBRL(custo) ?? 0;

    aoSalvar({
      id: produto?.id,
      nome: nome.trim(),
      codigoBarras: codigoBarras.trim(),
      marcaId: marcaId || undefined,
      plu: tipoVenda === 'G' ? (plu.trim() || undefined) : undefined,
      categoriaId: categoriaId || undefined,
      tipoVenda,
      precoCentavos,
      custoCentavos,
      estoqueMinimo: Number(estoqueMinimo),
      alertaValidadeDias: Number(alertaValidadeDias),
      estoqueInicial: Number(estoqueInicial),
      ativo,
    });
  }

  return (
    <Modal
      aberto={aberto}
      titulo={edicao ? 'Editar produto' : 'Novo produto'}
      descricao={
        edicao
          ? 'Altere os dados do produto. O estoque muda por entrada de estoque.'
          : 'Cadastre um produto do empório. O preço é por unidade (UN) ou por kg (G).'
      }
      onFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <Botao onClick={aoFechar} disabled={ocupado}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            type="submit"
            form="form-produto"
            disabled={ocupado}
            data-testid="salvar-produto"
          >
            <Save className="h-5 w-5" aria-hidden="true" />
            Salvar produto
          </Botao>
        </>
      }
    >
      <form
        id="form-produto"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          salvar();
        }}
      >
        {erroServidor && (
          <p
            role="alert"
            data-testid="erro-produto"
            className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
          >
            {erroServidor}
          </p>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-[17px] font-semibold text-slate-800">Nome do produto <span className="text-red-700" aria-hidden="true">*</span><span className="sr-only"> obrigat\u00f3rio</span></span>
          <input
            ref={refNome}
            type="text"
            aria-required="true"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex.: Chá Verde 50g"
            data-testid="produto-nome"
            data-foco-inicial
            aria-invalid={Boolean(erros.nome)}
            aria-describedby={erros.nome ? 'erro-produto-nome' : undefined}
            className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          />
          {erros.nome && (
            <span id="erro-produto-nome" className="text-[16px] font-semibold text-red-700">
              {erros.nome}
            </span>
          )}
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Código de barras {tipoVenda === 'UN' && <><span className="text-red-700" aria-hidden="true">*</span><span className="sr-only"> obrigatório</span></>}</span>
            <input
              ref={refCodigoBarras}
              type="text"
              aria-required={tipoVenda === 'UN'}
              required={tipoVenda === 'UN'}
              inputMode="numeric"
              value={codigoBarras}
              onChange={(e) => setCodigoBarras(e.target.value)}
              placeholder="Ex.: 7891000000001"
              data-testid="produto-codigo-barras"
              aria-invalid={Boolean(erros.codigoBarras)}
              aria-describedby={erros.codigoBarras ? 'erro-produto-codigo' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.codigoBarras && (
              <span id="erro-produto-codigo" className="text-[16px] font-semibold text-red-700">
                {erros.codigoBarras}
              </span>
            )}
            <span className="text-[15px] text-slate-500">
              {tipoVenda === 'G' ? 'Opcional para produtos a granel; a identificação será feita pelo PLU.' : 'Obrigatório para produtos vendidos por unidade.'}
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Categoria</span>
            <select
              value={categoriaId}
              onChange={(e) => setCategoriaId(e.target.value)}
              data-testid="produto-categoria"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              <option value="">Sem categoria</option>
              {categorias.map((categoria) => (
                <option key={categoria.id} value={categoria.id}>
                  {categoria.nome}
                </option>
              ))}
            </select>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={novaCategoria}
                onChange={(e) => setNovaCategoria(e.target.value)}
                maxLength={100}
                placeholder="Nova categoria"
                aria-label="Nome da nova categoria"
                data-testid="nova-categoria-nome"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border-2 border-slate-300 px-3 text-[16px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
              />
              <button
                type="button"
                onClick={() => void adicionarCategoria()}
                disabled={criandoCategoria || !novaCategoria.trim()}
                data-testid="criar-categoria"
                className="min-h-[44px] rounded-xl border-2 border-emerald-700 px-3 text-[15px] font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
              >
                {criandoCategoria ? 'Salvando...' : 'Adicionar'}
              </button>
            </div>
            {erroCategoria && <span role="alert" className="text-[15px] font-semibold text-red-700">{erroCategoria}</span>}
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Marca</span>
            <select value={marcaId} onChange={(e) => setMarcaId(e.target.value)} data-testid="produto-marca" className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[18px]">
              <option value="">Sem marca</option>
              {marcas.map((marca) => <option key={marca.id} value={marca.id}>{marca.nome}</option>)}
            </select>
            <div className="mt-2 flex gap-2">
              <input type="text" value={novaMarca} onChange={(e) => setNovaMarca(e.target.value)} maxLength={100} placeholder="Nova marca" aria-label="Nome da nova marca" data-testid="nova-marca-nome" className="min-h-[44px] min-w-0 flex-1 rounded-xl border-2 border-slate-300 px-3 text-[16px]" />
              <button type="button" onClick={() => void adicionarMarca()} disabled={criandoMarca || !novaMarca.trim()} data-testid="criar-marca" className="min-h-[44px] rounded-xl border-2 border-emerald-700 px-3 text-[15px] font-semibold text-emerald-800 disabled:opacity-50">{criandoMarca ? 'Salvando...' : 'Adicionar'}</button>
            </div>
            {erroMarca && <span role="alert" className="text-[15px] font-semibold text-red-700">{erroMarca}</span>}
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">PLU (produto a granel) {tipoVenda === 'G' && <><span className="text-red-700" aria-hidden="true">*</span><span className="sr-only"> obrigatório</span></>}</span>
            <input ref={refPlu} type="text" inputMode="numeric" maxLength={6} value={plu} onChange={(e) => setPlu(e.target.value.replace(/\D/g, '').slice(0, 6))} disabled={tipoVenda !== 'G'} required={tipoVenda === 'G'} aria-required={tipoVenda === 'G'} aria-invalid={Boolean(erros.plu)} aria-describedby={erros.plu ? 'erro-produto-plu' : undefined} placeholder="Ex.: 066200" data-testid="produto-plu" className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] disabled:bg-slate-100" />
            {erros.plu && <span id="erro-produto-plu" className="text-[16px] font-semibold text-red-700">{erros.plu}</span>}
            <span className="text-[15px] text-slate-500">{tipoVenda === 'G' ? 'Obrigatório: informe de 1 a 6 dígitos, preservando zeros à esquerda.' : 'Disponível somente para produtos vendidos por peso.'}</span>
          </label>
        </div>

        <fieldset>
          <legend className="text-[17px] font-semibold text-slate-800">Tipo de venda</legend>
          <div className="mt-2 flex gap-3">
            {(
              [
                { valor: 'UN', rotulo: 'Unidade (UN)' },
                { valor: 'G', rotulo: 'Granel (G)' },
              ] as const
            ).map((opcao) => (
              <label
                key={opcao.valor}
                className={`flex min-h-[48px] flex-1 cursor-pointer items-center gap-2 rounded-xl border-2 px-4 text-[18px] font-semibold ${
                  tipoVenda === opcao.valor
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="tipo-produto"
                  value={opcao.valor}
                  checked={tipoVenda === opcao.valor}
                  onChange={() => setTipoVenda(opcao.valor)}
                  data-testid={`produto-tipo-${opcao.valor}`}
                  className="h-5 w-5"
                />
                {opcao.rotulo}
              </label>
            ))}
          </div>
          <p className="mt-1 text-[15px] text-slate-500">
            No granel (G) o preço informado é o valor por quilo.
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Preço de venda (R$) <span className="text-red-700" aria-hidden="true">*</span><span className="sr-only"> obrigatório</span></span>
            <input
              ref={refPreco}
              type="text"
              aria-required="true"
              inputMode="decimal"
              value={preco}
              onChange={(e) => setPreco(e.target.value)}
              placeholder="0,00"
              data-testid="produto-preco"
              aria-invalid={Boolean(erros.preco)}
              aria-describedby={erros.preco ? 'erro-produto-preco' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.preco && (
              <span id="erro-produto-preco" className="text-[16px] font-semibold text-red-700">
                {erros.preco}
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Custo (R$)</span>
            <input
              type="text"
              inputMode="decimal"
              value={custo}
              onChange={(e) => setCusto(e.target.value)}
              placeholder="0,00"
              data-testid="produto-custo"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            <span className="text-[15px] text-slate-500">Opcional — usado nos relatórios.</span>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Estoque mínimo ({tipoVenda === 'G' ? 'gramas' : 'unidades'}) <span className="text-red-700" aria-hidden="true">*</span><span className="sr-only"> obrigatório</span></span>
            <input
              ref={refEstoqueMinimo}
              type="number"
              aria-required="true"
              min={1}
              value={estoqueMinimo}
              onChange={(e) => setEstoqueMinimo(e.target.value)}
              data-testid="produto-estoque-minimo"
              aria-invalid={Boolean(erros.estoqueMinimo)}
              aria-describedby={erros.estoqueMinimo ? 'erro-produto-minimo' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.estoqueMinimo && (
              <span id="erro-produto-minimo" className="text-[16px] font-semibold text-red-700">
                {erros.estoqueMinimo}
              </span>
            )}
            <span className="text-[15px] text-slate-500">{tipoVenda === 'G' ? 'Informe o limite em gramas (ex.: 500 = 500 g).' : 'Informe o limite em unidades.'} Abaixo disso, gera alerta.</span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">
              Avisar de validade com (dias)
            </span>
            <input
              ref={refAlerta}
              type="number"
              min={0}
              value={alertaValidadeDias}
              onChange={(e) => setAlertaValidadeDias(e.target.value)}
              data-testid="produto-alerta-validade"
              aria-invalid={Boolean(erros.alertaValidadeDias)}
              aria-describedby={erros.alertaValidadeDias ? 'erro-produto-alerta' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.alertaValidadeDias && (
              <span id="erro-produto-alerta" className="text-[16px] font-semibold text-red-700">
                {erros.alertaValidadeDias}
              </span>
            )}
            <span className="text-[15px] text-slate-500">0 = usa o padrão das Configurações.</span>
          </label>
        </div>

        {!edicao && (
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Estoque inicial</span>
            <input
              ref={refEstoqueInicial}
              type="number"
              min={0}
              value={estoqueInicial}
              onChange={(e) => setEstoqueInicial(e.target.value)}
              data-testid="produto-estoque-inicial"
              aria-invalid={Boolean(erros.estoqueInicial)}
              aria-describedby={erros.estoqueInicial ? 'erro-produto-inicial' : undefined}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
            {erros.estoqueInicial && (
              <span id="erro-produto-inicial" className="text-[16px] font-semibold text-red-700">
                {erros.estoqueInicial}
              </span>
            )}
            <span className="text-[15px] text-slate-500">
              Quantas unidades (ou gramas) entram agora. Depois, use “Entrada de estoque”.
            </span>
          </label>
        )}

        <label className="flex items-center gap-3 rounded-xl border-2 border-slate-200 px-4 py-3">
          <input
            type="checkbox"
            checked={ativo}
            onChange={(e) => setAtivo(e.target.checked)}
            data-testid="produto-ativo"
            className="h-6 w-6"
          />
          <span className="text-[18px] font-semibold text-slate-800">
            Produto ativo (aparece no PDV)
          </span>
        </label>
      </form>
    </Modal>
  );
};
