import React from 'react';
import App from './AppShell';
import { MarketplaceApp } from './marketplace/MarketplaceApp';

const MARKET_PREFIXES = ['/market', '/search', '/l/'];

function currentPath(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

/**
 * Keeps the live property-management app untouched and serves the public
 * marketplace surface (/market, /search, /l/:token) on its own routes.
 */
export default function Root() {
  const path = currentPath();
  const isMarket = MARKET_PREFIXES.some((prefix) => path === prefix.replace(/\/$/, '') || path.startsWith(prefix));
  if (isMarket) return <MarketplaceApp path={path} />;
  return <App />;
}
