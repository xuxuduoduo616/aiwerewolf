import React from 'react';
import postcss from 'postcss';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import CoinStore from './CoinStore';
import DailyCheckInView from './DailyCheckInView';
import EconomyBalances from './EconomyBalances';
import OnlineQualifierView from './OnlineQualifierView';
import SkinStore, { SkinPreviewContent, resolveSkinPresentation } from './SkinStore';
import { CHECK_IN_MILESTONES, createEmptyGuestEconomyState } from '../economy/ledger';
import { SKIN_CATALOG_BY_ID } from '../economy/catalog';
import type { EconomyViewState } from '../hooks/useEconomy';
import { resolveEquippedSkinName } from '../App';

const state = createEmptyGuestEconomyState();
const viewState: EconomyViewState = {
  coins: state.coins,
  crystals: state.crystals,
  inventory: state.inventory,
  equippedSkinId: state.equippedSkinId,
  checkInStreak: state.checkInStreak,
  lastCheckInDay: state.lastCheckInDay,
  serverDate: null,
  claimedMilestoneDays: state.claimedMilestoneDays,
  tutorialSeen: state.tutorialSeen,
  tutorialFinished: state.tutorialFinished,
  guestEvents: state.events,
  accountLedger: [],
  accountCatalog: [],
  nextCursor: null,
};
const noopMutation = () => ({ ok: false, code: 'invalid-request' as const, state });

const textContent = (node: React.ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!React.isValidElement(node)) return '';
  return textContent((node.props as { children?: React.ReactNode }).children);
};

const collectButtons = (node: React.ReactNode): React.ReactElement[] => {
  if (!React.isValidElement(node)) return [];
  const own = node.type === 'button' ? [node] : [];
  const children = React.Children.toArray((node.props as { children?: React.ReactNode }).children);
  return own.concat(children.flatMap(collectButtons));
};

describe('economy entry surfaces', () => {
  it('exposes exactly Coins Basic and Crystals Premium as named balances', () => {
    const balances = renderToStaticMarkup(<EconomyBalances coins={123} crystals={4} />);
    const store = renderToStaticMarkup(
      <CoinStore coins={123} coupons={999} crystals={4} onPurchase={vi.fn()} />,
    );
    const html = `${balances}${store}`;
    expect(html).toContain('123 Coins, Basic currency');
    expect(html).toContain('4 Crystals, Premium currency');
    expect(html).not.toContain('Coupons');
    expect(html).not.toContain('Shards');
    expect(html).not.toContain('redeem a skin');
    expect(html).not.toContain('999');
    expect(html).not.toContain('XP');
    expect(store.match(/class="wol-store-wallet-item /g)).toHaveLength(2);
  });

  it('renders the 7-day track and all five milestone reward descriptions', () => {
    const html = renderToStaticMarkup(
      <DailyCheckInView
        state={viewState}
        coins={0}
        crystals={0}
        isGuest
        ledgerCorrupt={false}
        phase="ready"
        pendingAction={null}
        mutationsDisabled={false}
        statusMessage=""
        feedback=""
        onCheckIn={noopMutation}
        onRefresh={vi.fn()}
        onOpenHistory={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    for (const value of [30, 40, 50, 60, 70, 100, 250]) expect(html).toContain(`${value} Coins`);
    for (const milestone of CHECK_IN_MILESTONES) {
      expect(html).toContain(`Day ${milestone.day}`);
      expect(html).toContain(milestone.label);
    }
    expect(html.match(/<progress/g)).toHaveLength(5);
  });

  it('drops its own h1 and back button when embedded in the lodging sheet', () => {
    const props = {
      state: viewState,
      coins: 0, crystals: 0, isGuest: true, ledgerCorrupt: false, phase: 'ready' as const, pendingAction: null,
      mutationsDisabled: false, statusMessage: '', feedback: '', onCheckIn: noopMutation, onRefresh: vi.fn(),
      onOpenHistory: vi.fn(), onBack: vi.fn(),
    };
    const page = renderToStaticMarkup(<DailyCheckInView {...props} />);
    const embedded = renderToStaticMarkup(<DailyCheckInView {...props} embedded />);
    expect(page).toContain('<h1 id="daily-check-in-title">Daily Check-In</h1>');
    expect(page).toContain('aria-label="Back to lobby"');
    expect(embedded).toContain('<h2 id="daily-check-in-title">Daily Check-In</h2>');
    expect(embedded).toContain('<h3 id="milestone-title">Streak Milestones</h3>');
    expect(embedded).not.toContain('<h1');
    expect(embedded).not.toContain('aria-label="Back to lobby"');
    expect(embedded).toContain('aria-label="Open economy history"');
  });

  it('states that qualifier registration and every live service are unavailable', () => {
    const onBack = vi.fn();
    const view = OnlineQualifierView({ onBack });
    const html = renderToStaticMarkup(view);
    expect(html).toContain('Registration is unavailable');
    expect(html).toContain('does not register players');
    expect(html).toContain('No live entrants');
    expect(html).toContain('no account, wallet, tournament, or network mutation');
    for (const button of collectButtons(view)) {
      (button.props as { onClick?: () => void }).onClick?.();
    }
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('cosmetic and tutorial contracts', () => {
  it('renders both cosmetic tiers, every price tier, preview/prompt metadata, and no remote image URL', () => {
    const html = renderToStaticMarkup(
      <SkinStore
        state={viewState}
        coins={0}
        crystals={0}
        isGuest
        ledgerCorrupt={false}
        phase="ready"
        statusMessage=""
        pendingAction={null}
        mutationsDisabled={false}
        filter="all"
        feedback=""
        onFilterChange={vi.fn()}
        onUnlock={noopMutation}
        onEquip={noopMutation}
        onRefresh={vi.fn()}
        onOpenHistory={vi.fn()}
      />,
    );
    for (const label of ['Basic, for coins', 'Premium, for crystals', '800 Coins', '1,400 Coins', '2,200 Coins', '3,200 Coins', '20 Crystals', '40 Crystals', '80 Crystals']) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('Art prompt metadata');
    expect(html).not.toContain('skin-prompt-metadata');
    expect(html.match(/class="skin-earnability"/g)).toHaveLength(4);
    for (const days of [12, 14, 24, 35]) {
      expect(html).toContain(`From zero: ${days} check-ins.`);
      expect(html).toContain(`With your balance: ${days} check-ins left.`);
    }
    const premiumCards = html.match(/<article[^>]+skin-card--premium[^>]+>[\s\S]*?<\/article>/g);
    expect(premiumCards).toHaveLength(3);
    for (const card of premiumCards ?? []) expect(card).not.toContain('skin-earnability');
    expect(html).toContain('Daily Check-In');
    expect(html).toContain('never change rules, AI decisions, rewards, hit areas, or hidden information');
    expect(html).not.toMatch(/<img[^>]+https?:\/\//);
  });

  it('keeps authenticated unlock and equip mutations visibly unavailable', () => {
    const html = renderToStaticMarkup(
      <SkinStore
        state={viewState}
        coins={999999}
        crystals={999}
        isGuest={false}
        ledgerCorrupt={false}
        phase="unavailable"
        statusMessage="Account economy is currently unavailable. No account assets were changed."
        pendingAction={null}
        mutationsDisabled
        filter="all"
        feedback=""
        onFilterChange={vi.fn()}
        onUnlock={noopMutation}
        onEquip={noopMutation}
        onRefresh={vi.fn()}
        onOpenHistory={vi.fn()}
      />,
    );
    expect(html).toContain('Account economy is currently unavailable');
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('renders account name, tier, currency and price from the verified server catalog', () => {
    const serverItem = {
      id: 'mist-wanderer',
      name: 'Server Mist Edition',
      itemKind: 'skin' as const,
      tier: 'premium' as const,
      currency: 'crystals' as const,
      price: 37,
      assetKey: 'server/mist-v2',
      purchaseEnabled: true,
    };
    const html = renderToStaticMarkup(
      <SkinStore
        state={{
          ...viewState,
          accountCatalog: [serverItem],
        }}
        coins={999999}
        crystals={37}
        isGuest={false}
        ledgerCorrupt={false}
        phase="ready"
        statusMessage=""
        pendingAction={null}
        mutationsDisabled={false}
        filter="all"
        feedback=""
        onFilterChange={vi.fn()}
        onUnlock={noopMutation}
        onEquip={noopMutation}
        onRefresh={vi.fn()}
        onOpenHistory={vi.fn()}
      />,
    );
    expect(html).toContain('Server Mist Edition');
    expect(html).toContain('Premium skin from the Core Collection');
    expect(html).toContain('37 Crystals');
    expect(html).toContain('Unlock Server Mist Edition for 37 crystals');
    expect(html).not.toContain('skin-earnability');

    const product = SKIN_CATALOG_BY_ID.get('mist-wanderer');
    expect(product).toBeDefined();
    const preview = renderToStaticMarkup(
      <SkinPreviewContent
        product={product!}
        presentation={resolveSkinPresentation(product!, false, serverItem)}
      />,
    );
    expect(preview).toContain('Server Mist Edition');
    expect(preview).toContain('Premium cosmetic');
    expect(preview).not.toContain('Mist Wanderer');
  });

  it('never falls back to guest economic or naming fields when an account catalog item is missing', () => {
    const html = renderToStaticMarkup(
      <SkinStore
        state={{ ...viewState, accountCatalog: [] }}
        coins={999999}
        crystals={999}
        isGuest={false}
        ledgerCorrupt={false}
        phase="ready"
        statusMessage=""
        pendingAction={null}
        mutationsDisabled={false}
        filter="all"
        feedback=""
        onFilterChange={vi.fn()}
        onUnlock={noopMutation}
        onEquip={noopMutation}
        onRefresh={vi.fn()}
        onOpenHistory={vi.fn()}
      />,
    );
    expect(html).toContain('Verified item unavailable');
    expect(html).toContain('Verified tier unavailable');
    expect(html).toContain('Verified price unavailable');
    expect(html).toContain('Price unavailable');
    expect(html).toContain('This cosmetic is unavailable in the verified server catalog.');
    expect(html).not.toContain('Mist Wanderer');
    expect(html).not.toContain('800 Coins');
    expect(html).not.toContain('20 Crystals');

    const product = SKIN_CATALOG_BY_ID.get('mist-wanderer');
    expect(product).toBeDefined();
    const preview = renderToStaticMarkup(
      <SkinPreviewContent
        product={product!}
        presentation={resolveSkinPresentation(product!, false)}
      />,
    );
    expect(preview).toContain('Verified item unavailable');
    expect(preview).toContain('Verified tier unavailable');
    expect(preview).toContain('Verified catalog details and price are unavailable');
    expect(preview).not.toContain('Mist Wanderer');
    expect(preview).not.toContain('Basic cosmetic');
  });

  it('uses the verified server name for account lobby equipment while guests keep local presentation', () => {
    const equippedState = {
      equippedSkinId: 'mist-wanderer',
      accountCatalog: [{
        id: 'mist-wanderer',
        name: 'Server Mist Edition',
        itemKind: 'skin' as const,
        tier: 'premium' as const,
        currency: 'crystals' as const,
        price: 37,
        assetKey: 'server/mist-v2',
        purchaseEnabled: true,
      }],
    };
    expect(resolveEquippedSkinName(equippedState, false)).toBe('Server Mist Edition');
    expect(resolveEquippedSkinName(equippedState, true)).toBe('Mist Wanderer');
    expect(resolveEquippedSkinName({ ...equippedState, accountCatalog: [] }, false))
      .toBe('Equipped cosmetic unavailable');
  });

});
