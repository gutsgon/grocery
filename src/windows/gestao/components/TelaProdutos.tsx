import React from 'react';
import { Barcode, PackagePlus, Pencil, Power, Search } from 'lucide-react';
import type { Product } from '../../../types';
import { ipcGestao, ouvirDataChanged } from '../../../lib/ipc-client';
import { mensagemErro } from '../../../lib/erros';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';

const CATEGORIAS = [
  { id: 'cat-cafe', nome: 'Cafés' },
  { id: 'cat-cha', nome: 'Chás' },
  { id: 'cat-tempero', nome: 'Temperos' },
  { id: 'cat-granel', nome: 'Grãos & Granel' },
  { id: 'cat-doce', nome: 'Doces & Naturais' },
];

const ATOR = 'Operador';

type Formulario = {
  nome: string;
  categoriaId: string;
  codigoBarras: string;
  tipoVenda: 'UN' | 'G';
  preco: string;
  custo: string;
  estoqueInicial: string;
  estoqueMinimo: string;
  alertaValidadeDias: string;
};

const FORM_VAZIO: Formulario = {
  nome: '', categoriaId: 'cat-cha', codigoBarras: '', tipoVenda: 'UN',
  preco: '', custo: '', estoqueInicial: '0', estoqueMinimo: '', alertaValidadeDias: '',
};

const moeda = (centavos: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(centavos / 100);

function paraCentavos(valor: string): number {
  const normalizado = valor.trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? Math.round(numero * 100) : NaN;
}

function quantidadeLabel(produto: Product): string {
  return produto.tipoVenda === 'G'
    ? `${produto.estoqueAtual.toLocaleString('pt-BR')} g`
    : `${produto.estoqueAtual.toLocaleString('pt-BR')} un`;
}

export const TelaProdutos: React.FC = () => {
  const [produtos, setProdutos] = React.useState<Product[]>([]);
  const [busca, setBusca] = React.useState('');
  const [filtro, setFiltro] = React.useState<'ATIVOS' | 'INATIVOS' | 'TODOS'>('ATIVOS');
  const [modalAberto, setModalAberto] = React.useState(false);
  const [produtoEditando, setProdutoEditando] = React.useState<Product | null>(null);
  const [form, setForm] = React.useState<Formulario>(FORM_VAZIO);
  const [carregando, setCarregando] = React.useState(true);
  const [salvando, setSalvando] = React.useState(false);
  const [erro, setErro] = React.useState('');
  const [aviso, setAviso] = React.useState('');

  const carregar = React.useCallback(async () => {
    setCarregando(true);
    const resultado = await ipcGestao.produtosListar();
    if (resultado.ok) setProdutos(resultado.data);
    else setErro(mensagemErro(resultado.error));
    setCarregando(false);
  }, []);

  React.useEffect(() => {
    void carregar();
    return ouvirDataChanged((entities) => {
      if (entities.includes('produtos') || entities.includes('estoque')) void carregar();
    });
  }, [carregar]);

  const produtosVisiveis = produtos.filter((produto) => {
    const termo = busca.trim().toLocaleLowerCase('pt-BR');
    const correspondeBusca = !termo ||
      produto.nome.toLocaleLowerCase('pt-BR').includes(termo) ||
      (produto.codigoBarras ?? '').includes(termo);
    const correspondeStatus = filtro === 'TODOS' ||
      (filtro === 'ATIVOS' ? produto.ativo : !produto.ativo);
    return correspondeBusca && correspondeStatus;
  });

  function abrirNovo() {
    setProdutoEditando(null);
    setForm(FORM_VAZIO);
    setErro('');
    setAviso('');
    setModalAberto(true);
  }

  function abrirEdicao(produto: Product) {
    setProdutoEditando(produto);
    setForm({
      nome: produto.nome,
      categoriaId: produto.categoriaId ?? '',
      codigoBarras: produto.codigoBarras ?? '',
      tipoVenda: produto.tipoVenda,
      preco: (produto.precoVendaCentavos / 100).toFixed(2).replace('.', ','),
      custo: (produto.custoCentavos / 100).toFixed(2).replace('.', ','),
      estoqueInicial: String(produto.estoqueAtual),
      estoqueMinimo: produto.estoqueMinimo === undefined ? '' : String(produto.estoqueMinimo),
      alertaValidadeDias: produto.alertaValidadeDias === undefined ? '' : String(produto.alertaValidadeDias),
    });
    setErro('');
    setAviso('');
    setModalAberto(true);
  }

  function atualizar<K extends keyof Formulario>(campo: K, valor: Formulario[K]) {
    setForm((atual) => ({ ...atual, [campo]: valor }));
  }

  async function salvar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErro('');
    setAviso('');

    const precoVendaCentavos = paraCentavos(form.preco);
    const custoCentavos = form.custo.trim() ? paraCentavos(form.custo) : 0;
    const estoqueInicial = Number(form.estoqueInicial);
    const estoqueMinimo = form.estoqueMinimo.trim() ? Number(form.estoqueMinimo) : undefined;
    const alertaValidadeDias = form.alertaValidadeDias.trim() ? Number(form.alertaValidadeDias) : undefined;

    if (!form.nome.trim()) return setErro('Informe o nome do produto.');
    if (!Number.isInteger(precoVendaCentavos) || precoVendaCentavos < 0) return setErro('Informe um preço válido. Ex.: 12,90.');
    if (!Number.isInteger(custoCentavos) || custoCentavos < 0) return setErro('Informe um custo válido.');
    if (!produtoEditando && (!Number.isInteger(estoqueInicial) || estoqueInicial < 0)) return setErro('O estoque inicial deve ser um número inteiro maior ou igual a zero.');
    if (estoqueMinimo !== undefined && (!Number.isInteger(estoqueMinimo) || estoqueMinimo < 0)) return setErro('O estoque mínimo deve ser um número inteiro maior ou igual a zero.');
    if (alertaValidadeDias !== undefined && (!Number.isInteger(alertaValidadeDias) || alertaValidadeDias < 0)) return setErro('O alerta de validade deve ser um número inteiro maior ou igual a zero.');

    setSalvando(true);
    try {
      const product = {
        ...(produtoEditando ? { id: produtoEditando.id } : {}),
        nome: form.nome.trim(),
        ...(form.categoriaId ? { categoriaId: form.categoriaId } : {}),
        ...(form.codigoBarras.trim() ? { codigoBarras: form.codigoBarras.trim() } : {}),
        tipoVenda: form.tipoVenda,
        precoVendaCentavos,
        custoCentavos,
        ...(!produtoEditando ? { estoqueAtual: estoqueInicial } : {}),
        ...(estoqueMinimo !== undefined ? { estoqueMinimo } : {}),
        ...(alertaValidadeDias !== undefined ? { alertaValidadeDias } : {}),
        ativo: true,
      } as const;
      const resultado = await ipcGestao.produtosSalvar({ product, ator: ATOR });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setModalAberto(false);
      setAviso(produtoEditando ? 'Produto atualizado com sucesso.' : 'Produto cadastrado com sucesso.');
      await carregar();
    } finally {
      setSalvando(false);
    }
  }

  async function desativar(produto: Product) {
    if (!window.confirm(`Desativar "${produto.nome}"? O histórico de vendas será preservado.`)) return;
    setErro('');
    const resultado = await ipcGestao.produtosDesativar({ id: produto.id, ator: ATOR });
    if (!resultado.ok) {
      setErro(mensagemErro(resultado.error));
      return;
    }
    setAviso(`Produto "${produto.nome}" desativado.`);
    await carregar();
  }

  return (
    <section className="space-y-6" data-testid="tela-produtos">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-emerald-700">Gestão de estoque</p>
          <h1 className="mt-1 text-3xl font-bold text-slate-900">Catálogo de produtos</h1>
          <p className="mt-2 text-base text-slate-600">Cadastre produtos e códigos de barras usados diretamente no caixa.</p>
        </div>
        <Botao onClick={abrirNovo} variante="primario" data-testid="novo-produto">
          <PackagePlus className="h-5 w-5" /> Novo produto
        </Botao>
      </header>

      {aviso && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800">{aviso}</div>}
      {erro && !modalAberto && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800">{erro}</div>}

      <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <label className="relative min-w-[240px] flex-1">
          <span className="sr-only">Buscar produtos</span>
          <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou código de barras" className="h-12 w-full rounded-lg border border-slate-300 pl-10 pr-3 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" />
        </label>
        <select aria-label="Filtrar produtos" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} className="h-12 rounded-lg border border-slate-300 bg-white px-3">
          <option value="ATIVOS">Ativos</option>
          <option value="INATIVOS">Inativos</option>
          <option value="TODOS">Todos</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div><h2 className="font-bold text-slate-900">Produtos cadastrados</h2><p className="text-sm text-slate-500">{produtosVisiveis.length} resultado(s)</p></div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-600">{produtos.filter((p) => p.ativo).length} ativos</span>
        </div>
        {carregando ? <p className="p-8 text-center text-slate-500">Carregando produtos…</p> :
          produtosVisiveis.length === 0 ? <p className="p-10 text-center text-slate-500">Nenhum produto encontrado. Cadastre o primeiro produto.</p> :
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-5 py-3">Produto</th><th className="px-5 py-3">Código de barras</th><th className="px-5 py-3">Preço</th><th className="px-5 py-3">Estoque</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Ações</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {produtosVisiveis.map((produto) => (
                  <tr key={produto.id} data-testid="linha-produto">
                    <td className="px-5 py-4"><p className="font-semibold text-slate-900">{produto.nome}</p><p className="text-xs text-slate-500">{produto.categoriaNome ?? 'Sem categoria'} · {produto.tipoVenda === 'G' ? 'Preço por kg' : 'Por unidade'}</p></td>
                    <td className="px-5 py-4 font-mono text-slate-600">{produto.codigoBarras || '—'}</td>
                    <td className="px-5 py-4 font-semibold">{moeda(produto.precoVendaCentavos)}{produto.tipoVenda === 'G' ? '/kg' : ''}</td>
                    <td className="px-5 py-4">{quantidadeLabel(produto)}</td>
                    <td className="px-5 py-4"><span className={produto.ativo ? 'rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700' : 'rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-500'}>{produto.ativo ? 'Ativo' : 'Inativo'}</span></td>
                    <td className="px-5 py-4"><div className="flex justify-end gap-2">
                      <button type="button" onClick={() => abrirEdicao(produto)} aria-label={`Editar ${produto.nome}`} className="rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-50"><Pencil className="h-4 w-4" /></button>
                      {produto.ativo && <button type="button" onClick={() => void desativar(produto)} aria-label={`Desativar ${produto.nome}`} className="rounded-lg border border-red-200 p-2 text-red-700 hover:bg-red-50"><Power className="h-4 w-4" /></button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
      </div>

      <Modal aberto={modalAberto} titulo={produtoEditando ? 'Editar produto' : 'Cadastrar produto'} descricao="Os valores são salvos no banco local e o código de barras fica disponível no PDV." onFechar={() => setModalAberto(false)} largura="lg"
        rodape={<><button type="button" onClick={() => setModalAberto(false)} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700">Cancelar</button><Botao type="submit" variante="primario" form="form-produto" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar produto'}</Botao></>}>
        <form id="form-produto" onSubmit={(e) => void salvar(e)} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {erro && <div role="alert" className="md:col-span-2 rounded-lg bg-red-50 p-3 text-sm text-red-800">{erro}</div>}
          <label className="md:col-span-2"><span className="mb-1 block text-sm font-semibold">Nome do produto *</span><input data-foco-inicial value={form.nome} onChange={(e) => atualizar('nome', e.target.value)} required maxLength={120} className="h-12 w-full rounded-lg border border-slate-300 px-3" placeholder="Ex.: Café especial 250 g" /></label>
          <label><span className="mb-1 block text-sm font-semibold">Categoria</span><select value={form.categoriaId} onChange={(e) => atualizar('categoriaId', e.target.value)} className="h-12 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Sem categoria</option>{CATEGORIAS.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
          <label><span className="mb-1 block text-sm font-semibold">Tipo de venda *</span><select value={form.tipoVenda} onChange={(e) => atualizar('tipoVenda', e.target.value as 'UN' | 'G')} className="h-12 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="UN">Por unidade</option><option value="G">A granel (por kg)</option></select></label>
          <label className="md:col-span-2"><span className="mb-1 flex items-center gap-2 text-sm font-semibold"><Barcode className="h-4 w-4" /> Código de barras</span><input value={form.codigoBarras} onChange={(e) => atualizar('codigoBarras', e.target.value.replace(/\s/g, ''))} maxLength={100} inputMode="numeric" className="h-12 w-full rounded-lg border border-slate-300 px-3 font-mono" placeholder="Bipe ou digite o código (opcional)" /></label>
          <label><span className="mb-1 block text-sm font-semibold">Preço de venda {form.tipoVenda === 'G' ? '(por kg)' : '(por unidade)'} *</span><input value={form.preco} onChange={(e) => atualizar('preco', e.target.value)} required inputMode="decimal" className="h-12 w-full rounded-lg border border-slate-300 px-3" placeholder="12,90" /></label>
          <label><span className="mb-1 block text-sm font-semibold">Custo (R$)</span><input value={form.custo} onChange={(e) => atualizar('custo', e.target.value)} inputMode="decimal" className="h-12 w-full rounded-lg border border-slate-300 px-3" placeholder="8,50" /></label>
          {!produtoEditando && <label><span className="mb-1 block text-sm font-semibold">Estoque inicial {form.tipoVenda === 'G' ? '(gramas)' : '(unidades)'}</span><input type="number" min="0" step="1" value={form.estoqueInicial} onChange={(e) => atualizar('estoqueInicial', e.target.value)} className="h-12 w-full rounded-lg border border-slate-300 px-3" /></label>}
          {produtoEditando && <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600"><strong>Estoque atual:</strong> {quantidadeLabel(produtoEditando)}. Para alterar o estoque, use Entrada de Estoque; isso mantém o livro de movimentações correto.</div>}
          <label><span className="mb-1 block text-sm font-semibold">Estoque mínimo {form.tipoVenda === 'G' ? '(gramas)' : '(unidades)'}</span><input type="number" min="0" step="1" value={form.estoqueMinimo} onChange={(e) => atualizar('estoqueMinimo', e.target.value)} className="h-12 w-full rounded-lg border border-slate-300 px-3" placeholder="Usar padrão da loja" /></label>
          <label><span className="mb-1 block text-sm font-semibold">Alerta de validade (dias)</span><input type="number" min="0" step="1" value={form.alertaValidadeDias} onChange={(e) => atualizar('alertaValidadeDias', e.target.value)} className="h-12 w-full rounded-lg border border-slate-300 px-3" placeholder="Usar padrão da loja" /></label>
          <p className="md:col-span-2 text-xs text-slate-500">* Campos obrigatórios. Produtos a granel usam preço por quilograma e estoque em gramas. A edição não altera o estoque automaticamente.</p>
        </form>
      </Modal>
    </section>
  );
};
