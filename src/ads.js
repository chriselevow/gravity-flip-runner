/*
 * Ad integration layer — the ONLY place the game talks to ads.
 * Currently a mock provider that shows placeholder overlays.
 * To ship: implement the same 5 methods with Poki (PokiSDK.commercialBreak /
 * rewardedBreak / gameplayStart / gameplayStop), CrazyGames (SDK.ad.requestAd
 * 'midgame' | 'rewarded', SDK.game.gameplayStart/Stop) or AdMob via Capacitor,
 * and swap `provider` below. The game only calls the exported `Ads` API.
 */
const INTERSTITIAL_EVERY = 4; // show an ad break on every 4th death

function mockOverlay(title, seconds, note) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'ad-overlay';
    el.innerHTML = `<div class="ad-box"><div class="ad-tag">AD</div>
      <div class="ad-title">${title}</div><div class="ad-count">${seconds}</div>
      <div class="ad-note">${note}</div></div>`;
    const stop = (e) => e.stopPropagation();
    el.addEventListener('pointerdown', stop);
    document.body.appendChild(el);
    let n = seconds;
    const c = el.querySelector('.ad-count');
    const iv = setInterval(() => {
      n--; c.textContent = n;
      if (n <= 0) { clearInterval(iv); el.remove(); resolve(true); }
    }, 1000);
  });
}

const MockProvider = {
  init: () => Promise.resolve(),
  gameplayStart() {},
  gameplayStop() {},
  showRewarded: () => mockOverlay('Rewarded video (mock)', 3, 'Placeholder — a real rewarded ad plays here.<br>You will revive when it ends.'),
  showInterstitial: () => mockOverlay('Ad break (mock)', 2, 'Placeholder interstitial — shown every 4th death.'),
};

let provider = MockProvider;
let deaths = 0;
let pendingInterstitial = false;

export const Ads = {
  init: () => provider.init(),
  gameplayStart: () => provider.gameplayStart(),
  gameplayStop: () => provider.gameplayStop(),
  /** Call once per death. */
  registerDeath() {
    deaths++;
    if (deaths % INTERSTITIAL_EVERY === 0) pendingInterstitial = true;
  },
  /** Await before restarting a run; shows an interstitial if one is due. */
  async beforeRestart() {
    if (!pendingInterstitial) return;
    pendingInterstitial = false;
    await provider.showInterstitial();
  },
  /** Resolves true if the player earned the reward. */
  rewarded: () => provider.showRewarded(),
};
