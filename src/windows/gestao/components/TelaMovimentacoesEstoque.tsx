import React from 'react';
import { ArrowDownToLine, History, RefreshCw } from 'lucide-react';
import type { Product } from '../../../types';
import type { GestaoLoteListado, HistoricoMovimentoEstoque, MotivoSaidaEstoque, ModoSaidaEstoque } from '../../../ipc-contract';
import { formatGramas } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { BuscaSelecionavel } from '../../../components/ui/BuscaSelecionavel';

export interface TelaMovimentacoesEstoqueProps {
  produtos: Product[];
  lotes: GestaoLoteListado[];
  historico: HistoricoMovimentoEstoque[];
  ocupado: boolean;
  erro?: string;
  aoRegistrar: (dados: {
    productId: string;
    quantidade: number;
    modo: ModoSaidaEstoque;
    motivo: MotivoSaidaEstoque;
    loteId?: string;
    observacao?: string;
    idempotencyKey: string;
  }) => Promise<boolean>;
  aoAtualizar: () => void;
  aoEditar: (dados: {
    movimentoId: number;
    productId: string;
    quantidade: number;
    motivo: MotivoSaidaEstoque;
    loteId?: string;
    observacao?: string;
  }) => Promise<boolean>;
}

const MOTIVOS: Array<{ value: MotivoSaidaEstoque; label: string }> = [
  { value: 'CONSUMO_INTERNO', label: 'Consumo interno' },
  { value: 'PERDA', label: 'Perda' },
  { value: 'AVARIA', label: 'Avaria' },
  { value: 'VENCIMENTO', label: 'Produto vencido' },
  { value: 'OUTROS', label: 'Outros motivos' },
];

function quantidadeTexto(qtd: number, tipo: 'UN' | 'G'): string {
  const prefixo = qtd < 0 ? '−' : '';
  const absoluto = Math.abs(qtd);
  return prefixo + (tipo === 'G' ? formatGramas(absoluto) : absoluto + ' un');
}

function dataHora(valor: string): string {
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? valor : data.toLocaleString('pt-BR');
}

function motivoTexto(valor?: string): string {
  if (!valor) return '—';
  const [codigo, ...resto] = valor.split(':');
  const label = MOTIVOS.find((m) => m.value === codigo)?.label ?? codigo;
  return resto.length ? label + ': ' + resto.join(':').trim() : label;
}

export const TelaMovimentacoesEstoque: React.FC<TelaMovimentacoesEstoqueProps> = ({
  produtos, lotes, historico, ocupado, erro, aoRegistrar, aoAtualizar, aoEditar,
}) => {
  const [productId, setProductId] = React.useState('');
  const [buscaLote, setBuscaLote] = React.useState('');
  const [validadeDe, setValidadeDe] = React.useState('');
  const [validadeAte, setValidadeAte] = React.useState('');
  const [quantidade, setQuantidade] = React.useState('');
  const [modo, setModo] = React.useState<ModoSaidaEstoque>('AUTOMATICO');
  const [motivo, setMotivo] = React.useState<MotivoSaidaEstoque>('CONSUMO_INTERNO');
  const [loteId, setLoteId] = React.useState('');
  const [observacao, setObservacao] = React.useState('');
  const [erroLocal, setErroLocal] = React.useState('');
  const [confirmando, setConfirmando] = React.useState(false);
  const [filtroHistorico, setFiltroHistorico] = React.useState('');
  const [filtroTipo, setFiltroTipo] = React.useState('');
  const [historicoExpandido, setHistoricoExpandido] = React.useState(false);
  const [movimentoEditando, setMovimentoEditando] = React.useState<HistoricoMovimentoEstoque | null>(null);
  const [editProductId, setEditProductId] = React.useState('');
  const [editQuantidade, setEditQuantidade] = React.useState('');
  const [editMotivo, setEditMotivo] = React.useState<MotivoSaidaEstoque>('CONSUMO_INTERNO');
  const [editObservacao, setEditObservacao] = React.useState('');
  const [editLoteId, setEditLoteId] = React.useState('');
  const produtoEditado = produtos.find((p) => p.id === editProductId);
  const lotesEditados = lotes.filter((l) => l.productId === editProductId &&
    (l.quantidadeAtual > 0 || l.id === movimentoEditando?.batchId));
  const exigeLoteEditado = Boolean(produtoEditado &&
    (produtoEditado.tipoVenda === 'G' || lotes.some((l) => l.productId === editProductId)));
  const tentativaRef = React.useRef<{ assinatura: string; chave: string } | null>(null);

  const disponiveis = produtos.filter((p) => p.ativo && p.estoqueAtual > 0);
  const opcoesProduto = disponiveis.map((p) => ({
    value: p.id,
    label: `${p.nome} · ${quantidadeTexto(p.estoqueAtual, p.tipoVenda)}`,
    searchText: `${p.nome} ${p.codigoBarras ?? ''}`,
  }));
  const produto = produtos.find((p) => p.id === productId);
  const lotesProduto = lotes.filter((l) => l.productId === productId && l.quantidadeAtual > 0);
  const agora = new Date();
  const hoje = [agora.getFullYear(), String(agora.getMonth() + 1).padStart(2, '0'), String(agora.getDate()).padStart(2, '0')].join('-');
  const lotesElegiveis = lotesProduto.filter((l) => motivo === 'VENCIMENTO'
    ? Boolean(l.validade && l.validade < hoje)
    : !l.validade || l.validade >= hoje);
  const lotesFiltrados = lotesElegiveis.filter((l) => {
    const termo = buscaLote.toLocaleLowerCase('pt-BR').trim();
    const codigo = l.codigoLote.toLocaleLowerCase('pt-BR');
    const validade = l.validade ?? '';
    const validadeBR = validade ? validade.split('-').reverse().join('/') : '';
    return (!termo || codigo.includes(termo) || validade.includes(termo) || validadeBR.includes(termo))
      && (!validadeDe || Boolean(validade && validade >= validadeDe))
      && (!validadeAte || Boolean(validade && validade <= validadeAte));
  });
  const opcoesLote = lotesFiltrados.map((l) => ({
    value: l.id,
    label: `${l.codigoLote} · saldo ${quantidadeTexto(l.quantidadeAtual, l.tipoVenda)} · validade ${l.validade ? l.validade.split('-').reverse().join('/') : 'não informada'}`,
    searchText: `${l.codigoLote} ${l.validade ?? ''} ${l.validade ? l.validade.split('-').reverse().join('/') : ''}`,
  }));
  const loteSelecionado = lotesProduto.find((l) => l.id === loteId);
  const exigeLote = Boolean(produto && (produto.tipoVenda === 'G' || lotesProduto.length > 0));
  const historicoFiltrado = historico.filter((m) =>
    (!filtroHistorico || m.productId === filtroHistorico) &&
    (!filtroTipo || m.tipo === filtroTipo)
  );
  const historicoVisivel = historicoExpandido ? historicoFiltrado : historicoFiltrado.slice(0, 30);

  function alterarProduto(id: string) {
    setProductId(id);
    setLoteId('');
    setConfirmando(false);
    setErroLocal('');
    tentativaRef.current = null;
  }

  function validar(): boolean {
    const qtd = Number(quantidade);
    if (!produto) { setErroLocal('Selecione um produto com estoque disponível.'); return false; }
    if (!Number.isSafeInteger(qtd) || qtd <= 0) { setErroLocal('Informe uma quantidade inteira maior que zero.'); return false; }
    if (qtd > produto.estoqueAtual) { setErroLocal('A quantidade supera o estoque atual do produto.'); return false; }
    if (exigeLote && modo === 'MANUAL' && !loteId) { setErroLocal('Selecione o lote de origem.'); return false; }
    if (modo === 'MANUAL' && loteSelecionado && qtd > loteSelecionado.quantidadeAtual) { setErroLocal('A quantidade supera o saldo do lote selecionado.'); return false; }
    if (exigeLote && modo === 'AUTOMATICO' && !lotesElegiveis.length) { setErroLocal(motivo === 'VENCIMENTO' ? 'Não há lotes vencidos com saldo para baixar.' : 'Não há lotes válidos com saldo para baixar.'); return false; }
    if (motivo === 'OUTROS' && !observacao.trim()) { setErroLocal('Descreva o motivo da saída.'); return false; }
    setErroLocal('');
    return true;
  }

  async function confirmarSaida() {
    if (!validar() || !produto) return;
    const dados = {
      productId, quantidade: Number(quantidade), modo, motivo,
      loteId: modo === 'MANUAL' && exigeLote ? loteId : undefined,
      observacao: observacao.trim() || undefined,
    };
    const assinatura = JSON.stringify(dados);
    if (!tentativaRef.current || tentativaRef.current.assinatura !== assinatura) {
      tentativaRef.current = { assinatura, chave: crypto.randomUUID() };
    }
    const sucesso = await aoRegistrar({ ...dados, idempotencyKey: tentativaRef.current.chave });
    if (sucesso) {
      tentativaRef.current = null;
      setQuantidade('');
      setObservacao('');
      setLoteId('');
      setConfirmando(false);
      setProductId('');
      setBuscaLote('');
      setValidadeDe('');
      setValidadeAte('');
    }
  }

  function iniciarEdicao(m: HistoricoMovimentoEstoque) {
    const partes = (m.motivo ?? '').split(':');
    const codigo = partes[0] as MotivoSaidaEstoque;
    setMovimentoEditando(m);
    setEditProductId(m.productId);
    setEditQuantidade(String(Math.abs(m.quantidade)));
    setEditMotivo(MOTIVOS.some((item) => item.value === codigo) ? codigo : 'OUTROS');
    setEditObservacao(m.observacao ?? partes.slice(1).join(':').trim());
    setEditLoteId(m.batchId ?? '');
  }

  async function salvarEdicao() {
    if (!movimentoEditando || !produtoEditado) return;
    const qtd = Number(editQuantidade);
    if (!Number.isSafeInteger(qtd) || qtd <= 0) return;
    if (exigeLoteEditado && !editLoteId) return;
    const sucesso = await aoEditar({
      movimentoId: movimentoEditando.id,
      productId: editProductId,
      quantidade: qtd,
      motivo: editMotivo,
      loteId: exigeLoteEditado ? editLoteId : undefined,
      observacao: editObservacao.trim() || undefined,
    });
    if (sucesso) setMovimentoEditando(null);
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">Movimentações de estoque</h1>
        <p className="text-[17px] text-slate-600">Registre retiradas, perdas e consumo interno. Toda saída fica no histórico.</p>
      </header>
      {erro && <div role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-900">{erro}</div>}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold text-slate-900"><ArrowDownToLine className="h-6 w-6 text-red-700" /> Nova saída de estoque</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-800">Pesquisar produto</span>
            <BuscaSelecionavel
              value={productId}
              options={opcoesProduto}
              placeholder="Digite nome ou código de barras"
              testId="saida-produto"
              emptyMessage="Nenhum produto com estoque corresponde à pesquisa."
              onChange={alterarProduto}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-800">Quantidade ({produto?.tipoVenda === 'G' ? 'gramas' : 'unidades'})</span>
            <input type="number" min="1" step="1" value={quantidade} onChange={(e) => { setQuantidade(e.target.value); setConfirmando(false); tentativaRef.current = null; }} data-testid="saida-quantidade" className="min-h-[48px] rounded-xl border-2 border-slate-300 px-3 text-[18px]" />
            {produto && <span className="text-sm text-slate-600">Disponível: {quantidadeTexto(produto.estoqueAtual, produto.tipoVenda)}</span>}
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-800">Motivo da saída</span>
            <select value={motivo} onChange={(e) => { setMotivo(e.target.value as MotivoSaidaEstoque); setLoteId(''); setConfirmando(false); }} className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3 text-[17px]">
              {MOTIVOS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-800">Seleção do lote</span>
            <select value={modo} onChange={(e) => { setModo(e.target.value as ModoSaidaEstoque); setLoteId(''); setConfirmando(false); }} className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3 text-[17px]">
              <option value="AUTOMATICO">Automático — prioridade por validade (FEFO)</option>
              <option value="MANUAL">Manual — escolher o lote</option>
            </select>
          </label>
          {exigeLote && modo === 'MANUAL' && <div className="flex flex-col gap-2 md:col-span-2">
            <span className="font-semibold text-slate-800">Lote de origem</span>
            <BuscaSelecionavel
              value={loteId}
              options={opcoesLote}
              placeholder="Pesquise pelo código do lote ou pela validade"
              testId="saida-lote"
              emptyMessage="Nenhum lote disponível corresponde aos filtros."
              onChange={(id) => { setLoteId(id); setConfirmando(false); }}
              onQueryChange={(query) => { setBuscaLote(query); setLoteId(''); setConfirmando(false); }}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                Validade a partir de
                <input type="date" value={validadeDe} max={validadeAte || undefined} onChange={(e) => { setValidadeDe(e.target.value); setLoteId(''); setConfirmando(false); }} data-testid="saida-lote-validade-de" className="min-h-[42px] rounded-lg border-2 border-slate-300 px-3" />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                Validade até
                <input type="date" value={validadeAte} min={validadeDe || undefined} onChange={(e) => { setValidadeAte(e.target.value); setLoteId(''); setConfirmando(false); }} data-testid="saida-lote-validade-ate" className="min-h-[42px] rounded-lg border-2 border-slate-300 px-3" />
              </label>
            </div>
            <p className="text-sm text-slate-600">{lotesFiltrados.length} lote(s) disponível(is). A busca considera código e validade; os filtros de data aceitam um período ou uma data exata.</p>
          </div>}
          <label className="flex flex-col gap-1 md:col-span-2">
            <span className="font-semibold text-slate-800">Observação {motivo === 'OUTROS' ? '(obrigatória)' : '(opcional)'}</span>
            <textarea value={observacao} onChange={(e) => { setObservacao(e.target.value); setConfirmando(false); }} maxLength={500} rows={2} className="rounded-xl border-2 border-slate-300 p-3 text-[16px]" placeholder="Ex.: retirada para consumo na loja, embalagem danificada..." />
          </label>
        </div>
        {exigeLote && modo === 'AUTOMATICO' && <p className="mt-3 rounded-lg bg-blue-50 p-3 text-[15px] text-blue-900">{motivo === 'VENCIMENTO' ? 'O sistema selecionará somente lotes já vencidos.' : 'O sistema priorizará os lotes válidos com vencimento mais próximo; lotes vencidos ficam de fora.'}</p>}
        {erroLocal && <p role="alert" data-testid="saida-erro" className="mt-4 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-900">{erroLocal}</p>}
        {confirmando && produto && <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4" data-testid="saida-confirmacao">
          <p className="font-bold text-amber-950">Confirme a retirada</p>
          <p className="mt-1 text-amber-900">{quantidadeTexto(Number(quantidade), produto.tipoVenda)} de {produto.nome} · {MOTIVOS.find((m) => m.value === motivo)?.label} · {modo === 'AUTOMATICO' ? 'seleção FEFO' : 'lote ' + (loteSelecionado?.codigoLote ?? '')}</p>
          <p className="mt-1 text-sm text-amber-900">Essa operação reduzirá o estoque e ficará registrada no histórico. Não poderá ser apagada; correções serão feitas com nova movimentação.</p>
        </div>}
        <div className="mt-5 flex flex-wrap gap-2">
          {!confirmando
            ? <Botao variante="perigo" tamanho="lg" disabled={ocupado || !productId} onClick={() => { if (validar()) setConfirmando(true); }} data-testid="saida-revisar">Revisar saída</Botao>
            : <><Botao variante="perigo" tamanho="lg" disabled={ocupado} onClick={() => void confirmarSaida()} data-testid="saida-confirmar">Confirmar baixa</Botao><Botao disabled={ocupado} onClick={() => setConfirmando(false)}>Voltar e revisar</Botao></>}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <header className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-[22px] font-bold text-slate-900"><History className="h-6 w-6 text-slate-700" /> Histórico de movimentações</h2>
          <Botao className="ml-auto" onClick={aoAtualizar} disabled={ocupado} data-testid="estoque-historico-atualizar"><RefreshCw className="h-4 w-4" /> Atualizar</Botao>
        </header>
        <div className="mb-4 grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1"><span className="font-semibold">Produto</span><select value={filtroHistorico} onChange={(e) => setFiltroHistorico(e.target.value)} className="min-h-[44px] rounded-lg border-2 border-slate-300 px-3"><option value="">Todos os produtos</option>{produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
          <label className="flex flex-col gap-1"><span className="font-semibold">Tipo de movimentação</span><select value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value)} className="min-h-[44px] rounded-lg border-2 border-slate-300 px-3"><option value="">Todos</option><option value="ENTRADA">Entradas</option><option value="VENDA">Vendas</option><option value="ESTORNO">Estornos</option><option value="AJUSTE">Consumo/ajustes</option><option value="PERDA">Perdas/avarias/vencimentos</option></select></label>
        </div>
        {movimentoEditando && (
          <div className="mb-4 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4" data-testid="editar-saida-form">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-emerald-950">Editar saída #{movimentoEditando.id}</h3>
              <Botao disabled={ocupado} onClick={() => setMovimentoEditando(null)}>Cancelar</Botao>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1"><span className="font-semibold">Produto</span>
                <select value={editProductId} onChange={(e) => { setEditProductId(e.target.value); setEditLoteId(''); }} className="min-h-[44px] rounded-lg border-2 border-slate-300 bg-white px-3">
                  {produtos.filter((p) => p.ativo).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1"><span className="font-semibold">Quantidade ({produtoEditado?.tipoVenda === 'G' ? 'gramas' : 'unidades'})</span>
                <input type="number" min="1" step="1" value={editQuantidade} onChange={(e) => setEditQuantidade(e.target.value)} className="min-h-[44px] rounded-lg border-2 border-slate-300 px-3" />
              </label>
              <label className="flex flex-col gap-1"><span className="font-semibold">Motivo</span>
                <select value={editMotivo} onChange={(e) => setEditMotivo(e.target.value as MotivoSaidaEstoque)} className="min-h-[44px] rounded-lg border-2 border-slate-300 bg-white px-3">
                  {MOTIVOS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              {exigeLoteEditado && <label className="flex flex-col gap-1"><span className="font-semibold">Lote de origem</span>
                <select value={editLoteId} onChange={(e) => setEditLoteId(e.target.value)} className="min-h-[44px] rounded-lg border-2 border-slate-300 bg-white px-3">
                  <option value="">Selecione o lote</option>
                  {lotesEditados.map((l) => <option key={l.id} value={l.id}>{l.codigoLote} · saldo {quantidadeTexto(l.quantidadeAtual + (l.id === movimentoEditando.batchId ? Math.abs(movimentoEditando.quantidade) : 0), l.tipoVenda)}</option>)}
                </select>
              </label>}
              <label className="flex flex-col gap-1 md:col-span-2"><span className="font-semibold">Observação</span>
                <textarea value={editObservacao} onChange={(e) => setEditObservacao(e.target.value)} maxLength={500} rows={2} className="rounded-lg border-2 border-slate-300 p-3" />
              </label>
            </div>
            <p className="mt-2 text-sm text-emerald-950">A correção atualiza o saldo do produto e do lote na mesma transação, preservando o histórico de auditoria.</p>
            <Botao variante="primario" tamanho="lg" disabled={ocupado || !produtoEditado || !Number.isSafeInteger(Number(editQuantidade)) || Number(editQuantidade) <= 0 || (exigeLoteEditado && !editLoteId) || (editMotivo === 'OUTROS' && !editObservacao.trim())} onClick={() => void salvarEdicao()} className="mt-3" data-testid="salvar-edicao-saida">Salvar correção</Botao>
          </div>
        )}
        {historicoVisivel.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-600">Nenhuma movimentação encontrada.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] border-collapse text-left">
          <thead><tr className="border-b-2 border-slate-200 text-sm text-slate-600"><th className="p-2">Data/hora</th><th className="p-2">Produto</th><th className="p-2">Movimento</th><th className="p-2">Quantidade</th><th className="p-2">Lote</th><th className="p-2">Responsável</th><th className="p-2">Ações</th></tr></thead>
          <tbody>{historicoVisivel.map((m) => <tr key={m.id} className="border-b border-slate-100" data-testid="estoque-movimento"><td className="p-2 text-sm">{dataHora(m.criadoEm)}</td><td className="p-2 font-semibold">{m.produtoNome}</td><td className="p-2">{m.tipo} · {motivoTexto(m.motivo)}{m.observacao && <span className="block text-sm text-slate-500">Obs.: {m.observacao}</span>}</td><td className={'p-2 font-bold tabular-nums ' + (m.quantidade < 0 ? 'text-red-700' : 'text-emerald-700')}>{quantidadeTexto(m.quantidade, m.tipoVenda)}</td><td className="p-2">{m.codigoLote ?? '—'}</td><td className="p-2">{m.ator ?? 'Histórico anterior'}</td><td className="p-2">{m.quantidade < 0 && ['AJUSTE', 'PERDA'].includes(m.tipo) && m.ator ? <Botao disabled={ocupado} onClick={() => iniciarEdicao(m)} data-testid="editar-movimento">Editar saída</Botao> : <span className="text-sm text-slate-400">Protegido</span>}</td></tr>)}</tbody>
        </table></div>}
        {historicoFiltrado.length > 30 && <Botao className="mt-3" onClick={() => setHistoricoExpandido((v) => !v)}>{historicoExpandido ? 'Mostrar menos' : 'Mostrar mais'}</Botao>}
        <p className="mt-3 text-sm text-slate-500">Exibindo até 100 movimentações recentes. Os registros anteriores são preservados.</p>
      </section>
    </div>
  );
};
