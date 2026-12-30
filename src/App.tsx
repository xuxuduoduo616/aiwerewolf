import type { AIExpressionModel } from './ai/modelCatalog';
import { fetchAvailableExpressionModels } from './ai/providerCapabilities';
import React, { Suspense, useState } from 'react';
import { GamePhase, type Role } from './types';
import useAuth from './hooks/useAuth';
import { useRecords } from './hooks/useRecords';
import { useGameState } from './hooks/useGameState';
import { purchaseUnavailable } from './hooks/useWallet';
import GlobalShell from './components/GlobalShell';
import type { ShellView } from './components/GlobalShell';
import VillageHome from './components/village/VillageHome';
import { DEFAULT_LODGING_SECTION, type LodgingSection } from './components/village/lodgingSections';
import type { ProfileSubTab } from './components/ProfileSubTabs';
import type { ShopSection } from './components/ShopView';
import StartGameFlow, { type StartOptions } from './components/StartGameFlow';
import UtilityMenu, { type UtilityDestination } from './components/UtilityMenu';
import type { UtilityPanelId } from './components/UtilityView';
import { useMailbox } from './mail/useMailbox';
import UnavailableNotice from './components/UnavailableNotice';
import EntryScene, { resolveEntryStage } from './components/village/EntryScene';
import { getSessionStore, markIntroSeen, shouldShowIntro } from './intro/introGate';
import ScreenFallback, { ScreenCurtain } from './components/ScreenFallback';
import { villageDisplayName, villageHandle } from './components/village/villageIdentity';
import { readMotionAllowed } from './components/village/villageCue';
import { HOW_TO_PLAY, type FolkEntry } from './components/village/folkContent';
import {
  GUEST_STAMP_HOLD_MS,
  guestHoldMs,
  parseFolkDeepLink,
  placeOpenerSelector,
  resolvePlaceOpener,
  type OpenedPlace,
  type PlaceOpener,
} from './components/village/villageNavigation';
import InkWorldBackdrop from './scene/InkWorldBackdrop';
import { resolveShellSceneId } from './scene/inkSceneConfig';
import { useDisplayLanguage } from './i18n';
import { updateDisplaySettings, useDisplaySettings } from './settings/displaySettings';
import { mapGameSetupToConfig, type GameSetup, type LobbySubview } from './lobbyFeatures';
import { useLobbyFeatures } from './hooks/useLobbyFeatures';
import { useLobbyBgm } from './hooks/useLobbyBgm';
import { useEconomy, type EconomyViewState } from './hooks/useEconomy';
import { useGuidedNightEnd } from './hooks/useGuidedNightEnd';
import { SKIN_CATALOG_BY_ID } from './economy/catalog';
import { useEquippedAvatarFrame, useEquippedSkinProduct } from './economy/equippedSkin';
import { navigateEconomyRoute, readEconomyRoute, type EconomyRoute } from './economy/routes';
import { setAnalyticsAuthToken, trackGuestEntered, trackLobbyEntered, trackSiteVisit } from './services/playerAnalytics';
import { getTerminalRewardRequest } from './economy/gameRewards';
import type { SkinStoreFilter } from './components/SkinStore';
import { setAIExpressionModel } from './ai/aiOrchestrator';
import './styles/game-responsive.css';
import './styles/economy.css';
import './styles/transitions.css';
import { Loader2 } from 'lucide-react';

// Everything below is off the first-screen path (login / lobby home) and is
// fetched on demand. The game room is prefetched as soon as the player opens
// the start flow so the match ceremony never waits on it.
const loadGameScreen = () => import('./screens/GameScreen');
const GameScreen = React.lazy(loadGameScreen);
const ShopView = React.lazy(() => import('./components/ShopView'));
const ProfileView = React.lazy(() => import('./components/ProfileView'));
const DailyCheckInView = React.lazy(() => import('./components/DailyCheckInView'));
const EconomyHistoryView = React.lazy(() => import('./components/EconomyHistoryView'));
const OnlineQualifierView = React.lazy(() => import('./components/OnlineQualifierView'));
const LobbyActivityView = React.lazy(() => import('./components/LobbyActivityView'));
const FactionSupportView = React.lazy(() => import('./components/FactionSupportView'));
const BattlePassView = React.lazy(() => import('./components/BattlePassView'));
const WolfVillagePreview = React.lazy(() => import('./components/WolfVillagePreview'));
const UtilityView = React.lazy(() => import('./components/UtilityView'));
const ProfileHistoryPanel = React.lazy(() => import('./components/ProfileHistoryPanel'));
const VillageFolkView = React.lazy(() => import('./components/village/VillageFolkView'));
const LodgingView = React.lazy(() => import('./components/village/LodgingView'));
const LodgingLetters = React.lazy(() => import('./components/village/LodgingLetters'));

/** The lodging's Wardrobe: match history has its own Records section there. */
const WARDROBE_TABS: readonly ProfileSubTab[] = ['outfits', 'skins'];

/**
 * One key per screen, so each screen swaps in with its transition. The lodging
 * section is left out: switching sections must not remount the lodging.
 */
export const shellViewKey = (
  utilityView: string | null,
  activeView: string,
  lobbySubview: LobbySubview,
): string => {
  if (utilityView) return `utility:${utilityView}`;
  if (activeView !== 'home') return activeView;
  return `home:${lobbySubview}`;
};

export type TurnstileGuestGateEvent =
  | { type: 'verified'; token: string }
  | { type: 'error' | 'expired' };

export const nextTurnstileToken = (event: TurnstileGuestGateEvent): string | null =>
  event.type === 'verified' ? event.token : null;

export const isTurnstileGuestGateOpen = (token: string | null): boolean => Boolean(token);

type AuthInputField = 'email' | 'username' | 'nickname' | 'code' | 'password';

export const authFieldDescribedBy = (
  field: AuthInputField,
  errorField: AuthInputField | null,
  helpId?: string,
): string | undefined => {
  const descriptionIds = [helpId, errorField === field ? 'auth-error' : undefined]
    .filter((value): value is string => Boolean(value));
  return descriptionIds.length > 0 ? descriptionIds.join(' ') : undefined;
};

export const resolveEquippedSkinName = (
  state: Pick<EconomyViewState, 'equippedSkinId' | 'accountCatalog'>,
  isGuest: boolean,
): string | null => {
  if (!state.equippedSkinId) return null;
  if (isGuest) return SKIN_CATALOG_BY_ID.get(state.equippedSkinId)?.name ?? null;
  return state.accountCatalog.find(item => item.id === state.equippedSkinId)?.name
    ?? 'Equipped cosmetic unavailable';
};

const App: React.FC = () => {
  const auth = useAuth();
  const [displayLanguage, toggleDisplayLanguage] = useDisplayLanguage();
  const [isIntroOpen, setIsIntroOpen] = useState(() => shouldShowIntro(getSessionStore()));
  const [activeView, setActiveView] = useState<ShellView>('home');
  const [lobbySubview, setLobbySubview] = useState<LobbySubview>('home');
  const [utilityView, setUtilityView] = useState<UtilityPanelId | null>(null);
  // The menu is a drawer over the current view, so opening it keeps the scene still.
  const [isUtilityMenuOpen, setIsUtilityMenuOpen] = useState(false);
  const menuNavigatingRef = React.useRef(false);
  // Coming back from a sheet, the menu focuses that sheet's row; from the HUD, Settings.
  const [menuFocusRow, setMenuFocusRow] = useState<UtilityDestination | undefined>(undefined);
  const [startRequestRevision, setStartRequestRevision] = useState(0);
  // "Guided first night" for the current match: UI state only, never part of GameSetup.
  const [guidedMatch, setGuidedMatch] = useState(false);
  const [shopSection, setShopSection] = useState<ShopSection>('skins');
  const [skinStoreFilter, setSkinStoreFilter] = useState<SkinStoreFilter>('all');
  const pendingSkinFilterRef = React.useRef<SkinStoreFilter | null>(null);
  const [folkRole, setFolkRole] = useState<FolkEntry | undefined>(undefined);
  // Keeps the entry scene up for a beat after "Play as Guest" so the 客 stamp paints.
  const [guestHold, setGuestHold] = useState(false);
  // The village control that opened Folk, Lodging or the terrace; focus returns to it.
  const placeOpenerRef = React.useRef<PlaceOpener | null>(null);
  const [lodgingSection, setLodgingSection] = useState<LodgingSection>(DEFAULT_LODGING_SECTION);
  const { time: villageTime } = useDisplaySettings();
  const historyReturnRef = React.useRef<EconomyRoute>({ page: 'lobby' });
  const rewardedTerminalIdRef = React.useRef<string | null>(null);
  const leaveRequestLockedRef = React.useRef(false);
  const utilityTriggerRef = React.useRef<HTMLButtonElement>(null);
  const guestPrincipalId = auth.guestIdentity?.id ?? null;
  const principalId = auth.isGuest ? guestPrincipalId : auth.session?.user.id ?? null;
  const publicName = auth.isGuest
    ? auth.guestIdentity?.label ?? ''
    : auth.profile?.nickname ?? auth.profile?.username ?? '';
  const publicHandle = auth.isGuest
    ? auth.guestIdentity
      ? `${auth.guestIdentity.id}${auth.guestIdentity.persistent ? '' : ' · This tab only'}`
      : ''
    : auth.profile ? `@${auth.profile.username}` : '';
  // What the village shows; publicName itself still feeds the match and records.
  const villageName = villageDisplayName(auth.isGuest, publicName);
  const rec = useRecords(auth.session, guestPrincipalId);
  const economy = useEconomy(auth.session, auth.isGuest, {}, guestPrincipalId);
  const lobbyFeatures = useLobbyFeatures(principalId);
  // Guests have no inbox. Kept mounted during matches, where quota notices arrive.
  const mailbox = useMailbox(
    auth.isGuest ? null : auth.profile?.id ?? null, auth.profile?.createdAt ?? '', auth.session?.accessToken ?? null,
  );
  const game = useGameState({
    session: auth.session,
    isGuest: auth.isGuest,
    profile: auth.profile,
    authEmail: auth.authEmail,
    guestPrincipalId,
    publicName,
    records: rec.records,
    setRecords: rec.setRecords,
    recordError: rec.recordError,
    setRecordError: rec.setRecordError,
  });
  const startRequestLockedRef = React.useRef(false);
  const pendingStartRef = React.useRef<{ setup: GameSetup; models: readonly AIExpressionModel[]; config: NonNullable<ReturnType<typeof mapGameSetupToConfig>> } | null>(null);
  const isLobbyBgmActive = auth.isAuthenticated
    && !auth.isRestoringSession
    && (game.phase === GamePhase.LOBBY || game.phase === GamePhase.LOGIN);
  const lobbyBgm = useLobbyBgm(isLobbyBgmActive);

  const closeIntro = React.useCallback(() => {
    markIntroSeen(getSessionStore());
    setIsIntroOpen(false);
  }, []);
  // A restored session skips the intro; signing out later goes to the login page.
  React.useEffect(() => {
    setAnalyticsAuthToken(auth.isGuest ? null : (auth.session?.accessToken ?? null));
  }, [auth.isGuest, auth.session?.accessToken]);
  React.useEffect(() => {
    trackSiteVisit(displayLanguage, auth.isGuest);
  }, []);
  React.useEffect(() => {
    if (auth.isAuthenticated && isIntroOpen) closeIntro();
  }, [auth.isAuthenticated, isIntroOpen, closeIntro]);

  const applyEconomyRoute = React.useCallback((route: EconomyRoute) => {
    setUtilityView(null);
    switch (route.page) {
      case 'lobby':
        setActiveView('home');
        setLobbySubview('home');
        break;
      case 'folk':
        setActiveView('home');
        setLobbySubview('folk');
        break;
      case 'lodging':
        setActiveView('home');
        setLobbySubview('lodging');
        setLodgingSection(route.section);
        break;
      case 'skin-store': {
        setActiveView('shop');
        setShopSection(route.section);
        const pendingFilter = pendingSkinFilterRef.current;
        pendingSkinFilterRef.current = null;
        setSkinStoreFilter(
          route.season === 'tidal'
            ? 'tidal'
            : pendingFilter && pendingFilter !== 'tidal'
              ? pendingFilter
              : 'all',
        );
        break;
      }
      case 'online-qualifier':
        setActiveView('home');
        setLobbySubview('online-qualifier');
        break;
      case 'daily-check-in':
        setActiveView('home');
        setLobbySubview('daily-check-in');
        break;
      case 'economy-history':
        setActiveView('home');
        setLobbySubview('economy-history');
        break;
    }
  }, []);

  const navigateEconomy = React.useCallback((route: EconomyRoute) => {
    applyEconomyRoute(route);
    navigateEconomyRoute(route);
  }, [applyEconomyRoute]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncRoute = () => {
      const folkLink = parseFolkDeepLink(window.location.hash);
      if (folkLink) {
        setFolkRole(folkLink.entry);
        applyEconomyRoute({ page: 'folk' });
        return;
      }
      applyEconomyRoute(readEconomyRoute());
    };
    syncRoute();
    window.addEventListener('hashchange', syncRoute);
    return () => window.removeEventListener('hashchange', syncRoute);
  }, [applyEconomyRoute]);

  React.useEffect(() => {
    const request = getTerminalRewardRequest({
      phase: game.phase,
      winner: game.winner,
      savedRecordId: game.savedRecordId,
      role: game.me?.role ?? null,
      hasConfig: Boolean(game.config),
    });
    if (!request || rewardedTerminalIdRef.current === request.gameId) return;
    rewardedTerminalIdRef.current = request.gameId;
    economy.rewardGame(request.gameId, request.won);
  }, [economy.rewardGame, game.config, game.me?.role, game.phase, game.savedRecordId, game.winner]);

  useGuidedNightEnd({ economy, principalId, guided: guidedMatch, phase: game.phase, winner: game.winner });

  const displayedCoins = economy.state.coins;
  const displayedCrystals = economy.state.crystals;
  const equippedSkinProduct = useEquippedSkinProduct(economy, auth.isGuest ? guestPrincipalId : auth.session?.user.id ?? null);
  const equippedFrame = useEquippedAvatarFrame(economy, auth.isGuest ? guestPrincipalId : auth.session?.user.id ?? null);

  // Only single-player exists, so Start Game opens match setup directly.
  const openStartGame = () => {
    rememberPlaceOpener('terrace');
    void loadGameScreen();
    setLobbySubview('match-setup');
  };

  const finishStartRequest = React.useCallback((
    setup: GameSetup, models: readonly AIExpressionModel[] = [], options?: StartOptions,
  ) => {
    const config = mapGameSetupToConfig(setup);
    if (!config || startRequestLockedRef.current) return;
    setGuidedMatch(Boolean(options?.guided));

    startRequestLockedRef.current = true;
    // The menu may have been opened while the start waited for model discovery.
    setIsUtilityMenuOpen(false);
    leaveRequestLockedRef.current = false;
    pendingStartRef.current = { setup, config, models: [...models] };
    if (game.difficulty === setup.difficulty) {
      setStartRequestRevision(revision => revision + 1);
    } else {
      game.setDifficulty(setup.difficulty);
    }
  }, [game.difficulty, game.setDifficulty]);

  React.useEffect(() => {
    const pending = pendingStartRef.current;
    if (!pending || game.difficulty !== pending.setup.difficulty) return;

    pendingStartRef.current = null;
    setAIExpressionModel(pending.setup.expressionModel, pending.setup.difficulty);
    game.startGame(pending.config, displayLanguage, {
      selection: pending.setup.expressionModel,
      models: pending.models,
      holdForIntro: true,
    });
    rec.setShowRecords(false);
  }, [displayLanguage, game.difficulty, game.startGame, rec.setShowRecords, startRequestRevision]);

  React.useEffect(() => {
    if (!guestHold) return undefined;
    const timer = window.setTimeout(() => setGuestHold(false), GUEST_STAMP_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [guestHold]);

  const atVillageHome = !utilityView && activeView === 'home' && lobbySubview === 'home';
  // Discover dialogue models in the village so Start Game rarely has to wait.
  const canDiscoverModels = atVillageHome && isLobbyBgmActive;
  React.useEffect(() => {
    if (canDiscoverModels) void fetchAvailableExpressionModels();
  }, [canDiscoverModels]);
  React.useEffect(() => {
    if (!atVillageHome || !placeOpenerRef.current || typeof document === 'undefined') return undefined;
    const selector = placeOpenerSelector(placeOpenerRef.current);
    let frame = 0;
    let tries = 0;
    // The home remounts (and may still be loading), so wait a few frames for the control.
    const attempt = () => {
      const target = document.querySelector<HTMLElement>(selector);
      if (target) {
        placeOpenerRef.current = null;
        target.focus({ preventScroll: true });
        return;
      }
      tries += 1;
      if (tries < 30) frame = window.requestAnimationFrame(attempt);
      else placeOpenerRef.current = null;
    };
    attempt();
    return () => window.cancelAnimationFrame(frame);
  }, [atVillageHome]);

  const rememberPlaceOpener = (place: OpenedPlace) => {
    if (typeof document === 'undefined' || !atVillageHome) return;
    placeOpenerRef.current = resolvePlaceOpener(document.activeElement, place);
  };

  // ── LOGIN ─────────────────────────────────────────────────────────────
  // One entry scene for restoring, arrival and the travel pass, so the
  // sign-in painting stays mounted between the beats.
  if (auth.isRestoringSession || !auth.isAuthenticated || guestHold) {
    return (
      <EntryScene
        stage={resolveEntryStage({ isRestoringSession: auth.isRestoringSession, isIntroOpen })}
        language={displayLanguage}
        auth={auth}
        onArrive={closeIntro}
        onReady={records => { trackLobbyEntered(false, displayLanguage); rec.setRecords(records); rec.setShowRecords(true); game.setPhase(GamePhase.LOBBY); }}
        onGuest={() => auth.handleGuest(identity => {
          trackGuestEntered(displayLanguage);
          if (guestHoldMs(readMotionAllowed()) > 0) setGuestHold(true);
          rec.loadLocalRecords(identity.id);
          rec.setShowRecords(true);
          game.setPhase(GamePhase.LOBBY);
        })}
      />
    );
  }

  // ── After login, everything renders inside the mobile shell ──────────
  // IMPORTANT: Game view renders full-screen (outside the mobile shell)
  // so it can be responsive on both desktop and mobile. Lobby/shop/profile
  // views remain inside the responsive application shell.
  const isInGame = game.phase !== GamePhase.LOBBY && game.phase !== GamePhase.LOGIN;

  if (isInGame) {
    const returnToLobby = () => {
      if (leaveRequestLockedRef.current) return;
      leaveRequestLockedRef.current = true;
      startRequestLockedRef.current = false;
      pendingStartRef.current = null;
      setActiveView('home');
      setLobbySubview('home');
      game.leaveGame();
      rec.setShowRecords(true);
      navigateEconomy({ page: 'lobby' });
    };

    return (
      <Suspense fallback={<ScreenFallback label="Preparing the village..." />}>
        <GameScreen
          game={game}
          rec={rec}
          isGuest={auth.isGuest}
          principalId={principalId}
          displayLanguage={displayLanguage}
          equippedSkinProduct={equippedSkinProduct}
          equippedFrame={equippedFrame}
          economyFeedback={economy.feedback}
          guided={guidedMatch}
          onReturnToLobby={returnToLobby}
        />
      </Suspense>
    );
  }

  // Determine which content view to show inside the shell
  const navigateShell = (view: ShellView) => {
    setUtilityView(null);
    if (view === 'home') {
      navigateEconomy({ page: 'lobby' });
      return;
    }
    if (view === 'shop') {
      navigateEconomy({ page: 'skin-store', season: 'all', section: 'skins' });
      return;
    }
    // Profile now lives in the lodging: its wardrobe holds outfits and skins.
    if (view === 'profile') {
      navigateEconomy({ page: 'lodging', section: 'wardrobe' });
      return;
    }
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    setActiveView(view);
  };

  const openSignIn = () => {
    auth.leaveGuestForAuth();
    game.setPhase(GamePhase.LOGIN);
  };

  const returnToVillage = () => navigateEconomy({ page: 'lobby' });

  const openFolk = (role?: Role) => {
    rememberPlaceOpener('folk');
    setFolkRole(role);
    navigateEconomy({ page: 'folk' });
  };

  // The Village Folk "How to play" scroll, from the menu or the Star Terrace.
  const openHowToPlay = () => {
    setFolkRole(HOW_TO_PLAY);
    navigateEconomy({ page: 'folk' });
  };

  const openHowToPlayFromMenu = () => {
    menuNavigatingRef.current = true;
    setIsUtilityMenuOpen(false);
    placeOpenerRef.current = resolvePlaceOpener(null, 'menu');
    openHowToPlay();
  };

  const openLodging = (section: LodgingSection = DEFAULT_LODGING_SECTION) => {
    rememberPlaceOpener('lodging');
    navigateEconomy({ page: 'lodging', section });
  };

  const openUtilityMenu = (focusRow?: UtilityDestination) => {
    menuNavigatingRef.current = false;
    setMenuFocusRow(focusRow);
    setIsUtilityMenuOpen(true);
  };

  const selectUtility = (destination: UtilityDestination) => {
    // Picking a row is a navigation: the new page takes focus, not the HUD button.
    menuNavigatingRef.current = true;
    setIsUtilityMenuOpen(false);
    if (destination !== 'user-center') {
      setUtilityView(destination);
      return;
    }
    // A guest signs in first and then lands on the same lodging wardrobe.
    // An account lands in the lodging; leaving it hands focus back to the HUD Menu.
    if (!auth.isGuest) placeOpenerRef.current = resolvePlaceOpener(null, 'menu');
    navigateShell('profile');
    if (auth.isGuest) openSignIn();
  };

  const lastRecord = rec.records[0];
  const lastMatch = lastRecord
    ? `${parseInt(lastRecord.boardId, 10)}-player match as ${lastRecord.role}, ${new Date(lastRecord.createdAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}`
    : null;

  // The Drawer returns focus to the HUD Menu button itself.
  const closeUtilityMenu = () => setIsUtilityMenuOpen(false);

  const renderDailyCheckIn = (returnRoute: EconomyRoute) => (
    <DailyCheckInView
      state={economy.state}
      coins={displayedCoins}
      crystals={displayedCrystals}
      isGuest={auth.isGuest}
      ledgerCorrupt={economy.ledgerCorrupt}
      phase={economy.phase}
      pendingAction={economy.pendingAction}
      mutationsDisabled={economy.mutationsDisabled}
      statusMessage={economy.statusMessage}
      feedback={economy.feedback}
      onCheckIn={economy.checkIn}
      onRefresh={economy.refresh}
      onOpenHistory={() => {
        historyReturnRef.current = returnRoute;
        navigateEconomy({ page: 'economy-history' });
      }}
      onBack={returnToVillage}
      embedded={returnRoute.page === 'lodging'}
    />
  );

  const signOutFromLodging = () => {
    auth.logoutAuth();
    rec.setRecords([]);
    game.setPhase(GamePhase.LOGIN);
    returnToVillage();
  };

  const renderLodgingSections = (): Record<LodgingSection, () => React.ReactNode> => ({
    records: () => (
      <ProfileHistoryPanel records={rec.records} recordsError={rec.recordError} isGuest={auth.isGuest} />
    ),
    wardrobe: () => (
      <ProfileView
        economy={economy}
        tabs={WARDROBE_TABS}
        onOpenStore={() => navigateEconomy({ page: 'skin-store', season: 'all', section: 'skins' })}
        onOpenDailyCheckIn={() => openLodging('daily')}
        records={rec.records}
        recordsError={rec.recordError}
        identityName={publicName}
        identityHandle={publicHandle}
        isGuest={auth.isGuest}
        showIdentity={false}
        onSignIn={() => {
          auth.leaveGuestForAuth();
          game.setPhase(GamePhase.LOGIN);
          returnToVillage();
        }}
        onSignOut={signOutFromLodging}
      />
    ),
    daily: () => renderDailyCheckIn({ page: 'lodging', section: 'daily' }),
    letters: () => (
      <LodgingLetters
        mailbox={mailbox}
        isGuest={auth.isGuest}
        onSignIn={openSignIn}
        onAction={action => (action === 'daily-check-in' ? openLodging('daily') : setUtilityView(action))}
      />
    ),
  });

  const renderLobbyContent = () => {
    switch (lobbySubview) {
      case 'home':
        return (
          <VillageHome
            onStartGame={openStartGame}
            onOpenFolk={openFolk}
            onOpenLodging={openLodging}
            onOpenMenu={() => openUtilityMenu()}
            identity={{ name: villageName, handle: publicHandle, isGuest: auth.isGuest }}
            recordCount={rec.records.length}
            onSignIn={openSignIn}
            equippedSkin={equippedSkinProduct}
            equippedFrame={equippedFrame}
            bgm={lobbyBgm}
            villageTime={villageTime}
            onToggleVillageTime={() => updateDisplaySettings({ time: villageTime === 'night' ? 'day' : 'night' })}
          />
        );
      case 'match-setup':
        return (
          <StartGameFlow
            onBackToLobby={() => setLobbySubview('home')}
            onConfirm={finishStartRequest}
            principalId={principalId}
            hasFinishedMatch={rec.records.length > 0}
            onOpenHowToPlay={openHowToPlay}
          />
        );
      case 'folk':
        return <VillageFolkView key={folkRole ?? 'first'} onBack={returnToVillage} initialRole={folkRole} language={displayLanguage} />;
      case 'lodging':
        return (
          <LodgingView
            section={lodgingSection}
            onSectionChange={openLodging}
            onBack={returnToVillage}
            isGuest={auth.isGuest}
            identity={{
              name: villageName,
              handle: villageHandle(auth.isGuest, publicHandle),
              title: publicHandle,
              skin: equippedSkinProduct,
              frame: equippedFrame,
            }}
            onSignIn={openSignIn}
            onSignOut={signOutFromLodging}
            sections={renderLodgingSections()}
          />
        );
      case 'activity':
        return (
          <LobbyActivityView
            claimedActivityIds={lobbyFeatures.state.claimedActivityIds}
            onClaimActivity={lobbyFeatures.claimActivity}
            onBack={() => setLobbySubview('home')}
          />
        );
      case 'faction-support':
        return (
          <FactionSupportView
            contributions={lobbyFeatures.state.factionContributions}
            onContribute={lobbyFeatures.contributeToFaction}
            onBack={() => setLobbySubview('home')}
          />
        );
      case 'battle-pass':
        return (
          <BattlePassView
            claimedTierIds={lobbyFeatures.state.claimedBattlePassTierIds}
            onClaimTier={lobbyFeatures.claimBattlePassTier}
            onClaimEligibleTiers={lobbyFeatures.claimEligibleBattlePassTiers}
            onBack={() => setLobbySubview('home')}
          />
        );
      case 'online-qualifier':
        return <OnlineQualifierView onBack={() => navigateEconomy({ page: 'lobby' })} />;
      case 'daily-check-in':
        return renderDailyCheckIn({ page: 'daily-check-in' });
      case 'economy-history':
        return (
          <EconomyHistoryView
            events={economy.state.guestEvents}
            accountLedger={economy.state.accountLedger}
            isGuest={auth.isGuest}
            phase={economy.phase}
            statusMessage={economy.statusMessage}
            feedback={economy.feedback}
            nextCursor={economy.state.nextCursor}
            loadingMore={economy.loadingMore}
            onLoadMore={economy.loadMore}
            onRefresh={economy.refresh}
            onBack={() => navigateEconomy(historyReturnRef.current)}
          />
        );
      default:
        return null;
    }
  };

  const renderShellContent = () => {
    // Game views are rendered OUTSIDE the shell (full-screen) — see isInGame above.
    // Lobby/shop/profile views remain inside the application shell.

    if (utilityView) {
      return (
        <UtilityView
          destination={utilityView}
          displayLanguage={displayLanguage}
          onToggleLanguage={toggleDisplayLanguage}
          isGuest={auth.isGuest}
          accountEmail={auth.isGuest ? '' : auth.profile?.email ?? ''}
          principalId={principalId ?? ''}
          lastMatch={lastMatch}
          mailbox={mailbox}
          onSignIn={openSignIn}
          onOpenDailyCheckIn={() => navigateEconomy({ page: 'daily-check-in' })}
          onOpenPanel={setUtilityView}
          onBack={() => {
            setUtilityView(null);
            openUtilityMenu(utilityView);
          }}
          voice={{
            enabled: game.ttsEnabled,
            volume: game.audioVolume,
            onEnabledChange: game.setTtsEnabled,
            onVolumeChange: game.setAudioVolume,
          }}
        />
      );
    }

    switch (activeView) {
      case 'home':
        return renderLobbyContent();
      case 'friends':
        return (
          <UnavailableNotice
            title="Friends"
            description="Friends and messaging are a preview of the social roadmap. This page does not connect to live social services."
            onBack={() => navigateShell('home')}
          />
        );
      case 'wolfvillage':
        return <WolfVillagePreview onBack={() => navigateShell('home')} />;
      case 'shop':
        return (
          <ShopView
            section={shopSection}
            onSectionChange={section => navigateEconomy({
              page: 'skin-store',
              season: section === 'skins' && skinStoreFilter === 'tidal' ? 'tidal' : 'all',
              section,
            })}
            skinFilter={skinStoreFilter}
            onSkinFilterChange={filter => {
              setSkinStoreFilter(filter);
              const targetSeason = filter === 'tidal' ? 'tidal' : 'all';
              const currentRoute = readEconomyRoute();
              if (
                currentRoute.page === 'skin-store'
                && currentRoute.section === 'skins'
                && currentRoute.season === targetSeason
              ) {
                return;
              }
              pendingSkinFilterRef.current = filter;
              navigateEconomyRoute({
                page: 'skin-store',
                season: targetSeason,
                section: 'skins',
              });
            }}
            economyState={economy.state}
            coins={displayedCoins}
            crystals={displayedCrystals}
            legacyCoupons={0}
            isGuest={auth.isGuest}
            ledgerCorrupt={economy.ledgerCorrupt}
            phase={economy.phase}
            statusMessage={economy.statusMessage}
            pendingAction={economy.pendingAction}
            mutationsDisabled={economy.mutationsDisabled}
            feedback={economy.feedback}
            onUnlock={economy.unlockSkin}
            onEquip={economy.equipSkin}
            onRefresh={economy.refresh}
            onOpenHistory={() => {
              historyReturnRef.current = {
                page: 'skin-store',
                season: skinStoreFilter === 'tidal' ? 'tidal' : 'all',
                section: shopSection,
              };
              navigateEconomy({ page: 'economy-history' });
            }}
            onPurchase={async (packId) => {
              const result = await purchaseUnavailable(packId);
              return { success: result.success, error: result.error };
            }}
          />
        );
      default:
        return null;
    }
  };

  return (
    <GlobalShell
      activeView={activeView === 'home' && lobbySubview === 'lodging' ? 'profile' : activeView}
      onNavigate={navigateShell}
      onOpenUtilityMenu={() => openUtilityMenu()}
      utilityTriggerRef={utilityTriggerRef}
      hasUnreadMail={mailbox.unreadCount > 0}
      fullscreen={false}
      sceneId={resolveShellSceneId(utilityView, activeView, lobbySubview)}
      coins={displayedCoins}
      coupons={0}
      crystals={displayedCrystals}
    >
      <Suspense fallback={<ScreenFallback inline />}>
        <div key={shellViewKey(utilityView, activeView, lobbySubview)} className="view-swap">
          {renderShellContent()}
        </div>
      </Suspense>
      <UtilityMenu
        open={isUtilityMenuOpen}
        onSelect={selectUtility}
        onOpenHowToPlay={openHowToPlayFromMenu}
        onClose={closeUtilityMenu}
        unreadMail={mailbox.unreadCount}
        isGuest={auth.isGuest}
        focusRowId={menuFocusRow}
        returnFocusRef={utilityTriggerRef}
        shouldReturnFocus={() => !menuNavigatingRef.current}
      />
      <ScreenCurtain />
      {economy.feedback && !utilityView && activeView === 'home' && lobbySubview === 'home' && (
        <p className="economy-global-feedback" role="status" aria-live="polite">
          {economy.feedback}
        </p>
      )}
    </GlobalShell>
  );
};

export default App;
