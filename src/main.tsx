/**
 * Entry point do renderer (Vite + React).
 * Detecta o tipo de janela via query param (?window=pdv|?window=gestao)
 * definido pelo Electron e monta o shell correspondente.
 */

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
// Importa o Tailwind (tokens + utilitários). Sem esta linha o bundle sai
// sem folha de estilo e o app renderiza como HTML puro.
import './index.css';

type WindowModule = { AppPDV?: React.ComponentType; AppGestao?: React.ComponentType };

function Shell() {
  const [Component, setComponent] = useState<React.ComponentType | null>(null);
  const params = new URLSearchParams(window.location.search);
  const windowType = (params.get('window') || 'pdv') as 'pdv' | 'gestao';

  useEffect(() => {
    const load = async () => {
      const mod = (await import(
        windowType === 'gestao'
          ? './windows/gestao/AppGestao'
          : './windows/pdv/AppPDV'
      )) as WindowModule;
      // Envolve em arrow function: um componente é uma FUNÇÃO e, passada
      // direto ao setter, o React a trataria como inicializador lazy do
      // estado (e a chamaria fora do ciclo de render → hooks inválidos).
      setComponent(() => mod.AppGestao ?? mod.AppPDV ?? null);
    };
    load();
  }, [windowType]);

  if (!Component) return null;
  return <Component />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Shell />
  </StrictMode>,
);
