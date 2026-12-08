/**
 * Entry point do renderer (Vite + React).
 * Detecta o tipo de janela via query param (?window=pdv|?window=gestao)
 * definido pelo Electron e monta o shell correspondente.
 */

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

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
      setComponent(mod.AppGestao ?? mod.AppPDV ?? null);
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
