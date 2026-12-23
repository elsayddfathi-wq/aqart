import React from 'react';
import { MarketplaceView } from './MarketplaceView';
import { PublicListingPage } from './PublicListingPage';
import { PublicSearchPage } from './PublicSearchPage';

/** Entry point for the public marketplace surface: /l/:token, /search, /market. */
export const MarketplaceApp: React.FC<{ path: string }> = ({ path }) => {
  const listingMatch = path.match(/^\/l\/(lst_[a-z0-9]+)/);
  if (listingMatch && listingMatch[1]) {
    return <PublicListingPage token={listingMatch[1]} />;
  }
  if (path.startsWith('/search')) {
    return <PublicSearchPage />;
  }
  return <MarketplaceView />;
};
