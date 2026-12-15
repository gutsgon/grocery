import React from 'react';
import { Truck, Plus, PackageCheck, Trash2, Copy } from 'lucide-react';
import type { Product } from '../../../types';
import { formatGramas } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

type ItemRecebimento = { productId: string; quantidade: string; validade: string; custo: string };

export interface TelaEntradaEstoqueProps {
  produtos: Product[];
  ocupado: boolean;
  erro?: string;
  aviso?: string;
  aoRegistrar: (dados: {
    itens: Array<{ productId: string; quantidade: number; validade?: string; custoCentavos: number }>;
    idempotencyKey: string;
  }) => Promise<boolean>;
}

function textoQuantidade(produto: Product): string {
  return produto.tipoVenda === 'G' ? formatGramas(produto.estoqueAtual) : `${produto.estoqueAtual} un`;
}

export const TelaEntradaEstoque: React.FC<TelaEntradaEstoqueProps> = ({ produtos, ocupado, erro, aviso, aoRegistrar }) => {
  const [produtoSelecionado, setProdutoSelecionado] = React.useState('');
  const [buscaProduto, setBuscaProduto] = React.useState('');
  const [itens, setItens] = React.useState<ItemRecebimento[]>([]);
  const [quantidadeComum, setQuantidadeComum] = React.useState('1');
  const [erroLocal, setErroLocal] = React.useState('');
  const tentativaRef = React.useRef<{ assinatura: string; chave: string } | null>(null);

  const termoProduto = buscaProduto.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const disponiveis = produtos.filter((p) => {
    if (itens.some((i) => i.productId === p.id)) return false;
    if (!termoProduto) return true;
    const nome = p.nome.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const codigo = (p.codigoBarras ?? '').replace(/\s/g, '').toLowerCase();
    return nome.includes(termoProduto) || codigo.includes(termoProduto.replace(/\s/g, ''));
  });

  function adicionarProduto() {
    if (!produtoSelecionado) return;
    setItens((atuais) => [...atuais, { productId: produtoSelecionado, quantidade: '1', validade: '', custo: '' }]);
    setProdutoSelecionado('');
    setBuscaProduto('');
    setErroLocal('');
  }

  function atualizarItem(productId: string, campo: keyof Omit<ItemRecebimento, 'productId'>, valor: string) {
    setItens((atuais) => atuais.map((item) => item.productId === productId ? { ...item, [campo]: valor } : item));
    tentativaRef.current = null;
  }

  function aplicarQuantidadeComum() {
    const qtd = Number(quantidadeComum);
    if (!Number.isSafeInteger(qtd) || qtd <= 0) {
      setErroLocal('Informe uma quantidade inteira maior que zero para aplicar a todos.');
      return;
    }
    setItens((atuais) => atuais.map((item) => ({ ...item, quantidade: String(qtd) })));
    tentativaRef.current = null;
    setErroLocal('');
  }

  async function registrar() {
    if (!itens.length) { setErroLocal('Adicione ao menos um produto ao recebimento.'); return; }
    const preparados = [] as Array<{ productId: string; quantidade: number; validade?: string; custoCentavos: number }>;
    for (const item of itens) {
      const produto = produtos.find((p) => p.id === item.productId);
      const quantidade = Number(item.quantidade);
      if (!produto || !Number.isSafeInteger(quantidade) || quantidade <= 0) {
        setErroLocal('Confira a quantidade de cada produto: deve ser um inteiro maior que zero.'); return;
      }
      if (produto.tipoVenda === 'G' && !item.validade) {
        setErroLocal(`Informe a validade do produto vendido por peso: ${produto.nome}.`); return;
      }
      if (item.validade && !/^\d{4}-\d{2}-\d{2}$/.test(item.validade)) {
        setErroLocal(`A validade de ${produto.nome} está inválida.`); return;
      }
      const custoTexto = item.custo.trim().replace(',', '.');
      const custoReais = custoTexto ? Number(custoTexto) : 0;
      if (!Number.isFinite(custoReais) || custoReais < 0 || Math.round(custoReais * 100) !== custoReais * 100) {
        setErroLocal(`Informe um custo válido para ${produto.nome} (ex.: 8,50).`); return;
      }
      preparados.push({ productId: item.productId, quantidade, validade: item.validade || undefined, custoCentavos: Math.round(custoReais * 100) });
    }
    setErroLocal('');
    const assinatura = JSON.stringify(preparados);
    if (!tentativaRef.current || tentativaRef.current.assinatura !== assinatura) {
      tentativaRef.current = { assinatura, chave: crypto.randomUUID() };
    }
    const sucesso = await aoRegistrar({ itens: preparados, idempotencyKey: tentativaRef.current.chave });
    if (sucesso) { tentativaRef.current = null; setItens([]); setQuantidadeComum('1'); }
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">Entrada de estoque</h1>
        <p className="text-[17px] text-slate-600">Registre vários produtos de um mesmo recebimento. O código do lote é gerado automaticamente.</p>
      </header>
      {erro && <Banner titulo="Não foi possível registrar a entrada" mensagem={erro} tom="erro" onFechar={() => undefined} />}
      {aviso && <Banner titulo="Recebimento registrado" mensagem={aviso} tom="info" onFechar={() => undefined} />}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold text-slate-900"><Truck className="h-6 w-6 text-emerald-700" /> Novo recebimento</h2>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex min-w-[260px] flex-1 flex-col gap-1">
            <span className="font-semibold text-slate-800">Pesquisar produto</span>
            <input type="search" value={buscaProduto} onChange={(e) => setBuscaProduto(e.target.value)} placeholder="Digite o nome ou código de barras" data-testid="entrada-produto-busca" className="min-h-[44px] rounded-xl border-2 border-slate-300 bg-white px-3 text-[16px]" />
            <span className="font-semibold text-slate-800">Adicionar produto</span>
            <select value={produtoSelecionado} onChange={(e) => setProdutoSelecionado(e.target.value)} data-testid="entrada-produto" className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3 text-[17px]">
              <option value="">Selecione um produto</option>
              {disponiveis.map((p) => <option key={p.id} value={p.id}>{p.nome} ({p.tipoVenda === 'G' ? 'Gramas' : 'Unidades'} · estoque {textoQuantidade(p)})</option>)}
            </select>
          </label>
          <Botao variante="primario" tamanho="lg" onClick={adicionarProduto} disabled={!produtoSelecionado || ocupado} data-testid="entrada-adicionar-produto"><Plus className="h-5 w-5" /> Adicionar</Botao>
        </div>

        {itens.length > 0 && <>
          <div className="mt-5 flex flex-wrap items-end gap-3 rounded-xl bg-slate-50 p-3">
            <label className="flex flex-col gap-1"><span className="text-[15px] font-semibold">Quantidade igual para todos</span><input type="number" min="1" step="1" value={quantidadeComum} onChange={(e) => setQuantidadeComum(e.target.value)} data-testid="entrada-quantidade-comum" className="min-h-[44px] w-44 rounded-lg border-2 border-slate-300 px-3" /></label>
            <Botao variante="secundario" onClick={aplicarQuantidadeComum} data-testid="entrada-aplicar-quantidade"><Copy className="h-4 w-4" /> Aplicar a todos</Botao>
            <span className="text-[14px] text-slate-500">Você ainda pode editar cada produto separadamente.</span>
          </div>
          <div className="mt-4 flex flex-col gap-3">
            {itens.map((item) => {
              const produto = produtos.find((p) => p.id === item.productId)!;
              return <div key={item.productId} data-testid="entrada-item" className="grid gap-3 rounded-xl border border-slate-200 p-4 md:grid-cols-[minmax(160px,1.4fr)_minmax(110px,.7fr)_minmax(150px,.9fr)_minmax(120px,.7fr)_auto] md:items-end">
                <div className="min-w-0"><p className="font-semibold text-slate-900">{produto.nome}</p><p className="text-sm text-slate-500">{produto.tipoVenda === 'G' ? 'Quantidade em gramas' : 'Quantidade em unidades'}</p></div>
                <label className="flex flex-col gap-1"><span className="text-sm font-semibold">Quantidade ({produto.tipoVenda === 'G' ? 'g' : 'un'})</span><input type="number" min="1" step="1" value={item.quantidade} onChange={(e) => atualizarItem(item.productId, 'quantidade', e.target.value)} data-testid={`entrada-quantidade-${item.productId}`} className="min-h-[44px] w-full rounded-lg border-2 border-slate-300 px-3" /></label>
                <label className="flex flex-col gap-1"><span className="text-sm font-semibold">Validade {produto.tipoVenda === 'G' ? '(obrigatória)' : '(opcional)'}</span><input type="date" value={item.validade} onChange={(e) => atualizarItem(item.productId, 'validade', e.target.value)} data-testid={`entrada-validade-${item.productId}`} className="min-h-[44px] w-full rounded-lg border-2 border-slate-300 px-3" /></label>
                <label className="flex flex-col gap-1"><span className="text-sm font-semibold">Custo unitário (R$)</span><input type="text" inputMode="decimal" placeholder="0,00" value={item.custo} onChange={(e) => atualizarItem(item.productId, 'custo', e.target.value)} data-testid={`entrada-custo-${item.productId}`} className="min-h-[44px] w-full rounded-lg border-2 border-slate-300 px-3" /></label>
                <Botao variante="perigo" aria-label={`Remover ${produto.nome}`} onClick={() => setItens((atuais) => atuais.filter((i) => i.productId !== item.productId))}><Trash2 className="h-5 w-5" /></Botao>
              </div>;
            })}
          </div>
        </>}

        {erroLocal && <p role="alert" data-testid="entrada-erro" className="mt-4 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-900">{erroLocal}</p>}
        <div className="mt-5"><Botao variante="primario" tamanho="lg" onClick={() => void registrar()} disabled={ocupado || itens.length === 0} data-testid="entrada-registrar"><PackageCheck className="h-5 w-5" /> Registrar recebimento ({itens.length} produto(s))</Botao></div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold text-slate-900"><PackageCheck className="h-6 w-6 text-emerald-700" /> Estoque atual</h2>
        <ul className="mt-4 flex flex-col gap-2">{produtos.map((p) => <li key={p.id} data-testid="entrada-estoque-item" className="flex min-h-[44px] flex-wrap items-center gap-3 rounded-xl border border-slate-200 px-4 py-2"><span className="font-semibold text-slate-900">{p.nome}</span><span className="ml-auto text-lg font-bold tabular-nums">{textoQuantidade(p)}</span></li>)}</ul>
      </section>
    </div>
  );
};
