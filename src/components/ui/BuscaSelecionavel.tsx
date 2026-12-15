import React from 'react';

export interface OpcaoBusca {
  value: string;
  label: string;
  searchText?: string;
}

interface BuscaSelecionavelProps {
  value: string;
  options: OpcaoBusca[];
  placeholder: string;
  testId: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onQueryChange?: (query: string) => void;
  emptyMessage?: string;
}

function normalizar(valor: string): string {
  return Array.from(valor.normalize('NFD'))
    .filter((caractere) => {
      const codigo = caractere.codePointAt(0) ?? 0;
      return codigo < 0x0300 || codigo > 0x036f;
    })
    .join('')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

export const BuscaSelecionavel: React.FC<BuscaSelecionavelProps> = ({
  value, options, placeholder, testId, disabled = false, onChange, onQueryChange,
  emptyMessage = 'Nenhum resultado encontrado.',
}) => {
  const [query, setQuery] = React.useState('');
  const [aberto, setAberto] = React.useState(false);
  const [ativo, setAtivo] = React.useState(0);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const selecionada = options.find((option) => option.value === value);
  const filtradas = React.useMemo(() => {
    const termo = normalizar(query);
    if (!termo) return options;
    return options.filter((option) => normalizar(option.searchText ?? option.label).includes(termo));
  }, [options, query]);

  React.useEffect(() => {
    if (!aberto) setQuery(selecionada?.label ?? '');
  }, [aberto, selecionada?.label]);

  React.useEffect(() => {
    function fechar(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setAberto(false);
    }
    document.addEventListener('mousedown', fechar);
    return () => document.removeEventListener('mousedown', fechar);
  }, []);

  function atualizarBusca(valor: string) {
    setQuery(valor);
    setAberto(true);
    setAtivo(0);
    onQueryChange?.(valor);
    if (value) onChange('');
  }

  function selecionar(opcao: OpcaoBusca) {
    onChange(opcao.value);
    setQuery(opcao.label);
    setAberto(false);
  }

  function teclado(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setAberto(true);
      setAtivo((indice) => Math.min(indice + 1, Math.max(filtradas.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setAtivo((indice) => Math.max(indice - 1, 0));
    } else if (event.key === 'Enter') {
      if (aberto && filtradas.length) {
        event.preventDefault();
        selecionar(filtradas[ativo] ?? filtradas[0]);
      }
    } else if (event.key === 'Escape') {
      setAberto(false);
      setQuery(selecionada?.label ?? '');
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={aberto}
        aria-controls={testId + '-opcoes'}
        aria-activedescendant={aberto && filtradas[ativo] ? testId + '-opcao-' + ativo : undefined}
        autoComplete="off"
        value={aberto ? query : (selecionada?.label ?? query)}
        disabled={disabled}
        placeholder={placeholder}
        data-testid={testId}
        onFocus={() => { setQuery(selecionada?.label ?? ''); setAberto(true); }}
        onChange={(event) => atualizarBusca(event.target.value)}
        onKeyDown={teclado}
        className="min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[17px] focus:border-amber-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
      />
      {aberto && (
        <ul id={testId + '-opcoes'} role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-300 bg-white py-1 shadow-lg">
          {filtradas.length ? filtradas.map((opcao, indice) => (
            <li
              id={testId + '-opcao-' + indice}
              key={opcao.value}
              role="option"
              aria-selected={opcao.value === value}
              className={`cursor-pointer px-3 py-3 text-[16px] ${indice === ativo ? 'bg-amber-50' : 'hover:bg-slate-50'}`}
              onMouseEnter={() => setAtivo(indice)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selecionar(opcao)}
            >
              {opcao.label}
            </li>
          )) : <li className="px-3 py-3 text-sm text-slate-500">{emptyMessage}</li>}
        </ul>
      )}
    </div>
  );
};
