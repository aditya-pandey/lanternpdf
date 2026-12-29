<script lang="ts">
  /** The lantern of the logo, hung up and lit, with pages in its light. For the first screen. */
  const SHEET = 'M0 0H58V28H86V120H0Z';
  const FOLD = 'M63 0 86 23H63Z';
</script>

<svg class="scene" viewBox="0 0 460 400" aria-hidden="true">
  <circle class="far" cx="230" cy="206" r="188" />
  <circle class="near" cx="230" cy="206" r="138" />
  <g class="sheet" style:--turn="-14deg" style:--at="0ms">
    <path class="paper" d={SHEET} transform="translate(28 214)" />
    <path class="light" d={FOLD} transform="translate(28 214)" />
    <path class="line" d="M39 246h34M39 264h62M39 282h54M39 300h62M39 318h36" />
  </g>
  <g class="sheet" style:--turn="13deg" style:--at="90ms">
    <path class="paper" d={SHEET} transform="translate(348 70)" />
    <path class="light" d={FOLD} transform="translate(348 70)" />
    <path class="line" d="M359 102h34M359 120h20M359 156h62M359 174h36" />
    <path class="bars" d="M385 114h36v12h-36zM359 132h50v12h-50z" />
  </g>
  <g class="sheet" style:--turn="9deg" style:--at="180ms">
    <path class="paper" d={SHEET} transform="translate(344 252) scale(.78)" />
    <path class="light" d={FOLD} transform="translate(344 252) scale(.78)" />
    <path class="sky" d="M353 286h49v28h-49z" />
    <path class="line" d="M353 326h40" />
  </g>
  <path class="cord" d="M230-400V93" />
  <g class="lantern" transform="translate(102 78)">
    <path fill="#FFFFFF" d="M102 49 V38 A26 26 0 0 1 154 38 V49 H139 V38 A11 11 0 0 0 117 38 V49 Z" />
    <path fill="#FFC91F" d="M169.88 62.88 A1.24 1.24 0 0 1 169 65 L87 65 A1.24 1.24 0 0 1 86.12 62.88 L102 47 L154 47 Z" />
    <path class="left" fill="#FFC91F" d="M72.88 76.12 A1.24 1.24 0 0 1 75 77 L75 189 A1.24 1.24 0 0 1 72.88 189.88 L37.12 154.12 A7.24 7.24 0 0 1 35 149 L35 117 A7.24 7.24 0 0 1 37.12 111.88 Z" />
    <path class="right" fill="#FF8A1F" d="M181 77 A1.24 1.24 0 0 1 183.12 76.12 L218.88 111.88 A7.24 7.24 0 0 1 221 117 L221 149 A7.24 7.24 0 0 1 218.88 154.12 L183.12 189.88 A1.24 1.24 0 0 1 181 189 Z" />
    <path fill="#FFFFFF" d="M84 77 A3 3 0 0 1 87 74 L123 74 A3 3 0 0 1 126 77 L126 117 A3 3 0 0 0 129 120 L169 120 A3 3 0 0 1 172 123 L172 151 A7.24 7.24 0 0 1 169.88 156.12 L136.12 189.88 A7.24 7.24 0 0 1 131 192 L87 192 A3 3 0 0 1 84 189 Z" />
    <path fill="#FFC91F" d="M134 77 A1.24 1.24 0 0 1 136.12 76.12 L169.88 109.88 A1.24 1.24 0 0 1 169 112 L137 112 A3 3 0 0 1 134 109 Z" />
    <path fill="#FF8A1F" d="M86.12 203.12 A1.24 1.24 0 0 1 87 201 L169 201 A1.24 1.24 0 0 1 169.88 203.12 L156.12 216.88 A7.24 7.24 0 0 1 151 219 L105 219 A7.24 7.24 0 0 1 99.88 216.88 Z" />
    <path fill="#FFC91F" d="M102 231 A3 3 0 0 1 105 228 L151 228 A3 3 0 0 1 154 231 L154 239 A3 3 0 0 1 151 242 L105 242 A3 3 0 0 1 102 239 Z" />
    <path class="window" fill="none" d="M93 83H117V129H163V150.27L130.27 183H93Z" />
  </g>
</svg>

<style>
  .scene {
    display: block;
    /* The cord goes on up to the edge of the screen. */
    overflow: visible;
    pointer-events: none;
  }
  .far {
    fill: #6a2cf8;
  }
  .near {
    fill: #7d47ff;
  }
  .paper {
    fill: var(--paper);
  }
  .light {
    fill: var(--light);
  }
  .sky {
    fill: #a27bff;
  }
  .bars {
    fill: #14181b;
  }
  .line {
    fill: none;
    stroke: #d9cbff;
    stroke-width: 6;
  }
  .cord {
    fill: none;
    stroke: var(--on-violet);
    stroke-width: 4;
  }
  /* It would run through the name and the menu. */
  @media (max-width: 1060px), (max-height: 480px) {
    .cord {
      display: none;
    }
  }
  .sheet {
    transform: rotate(var(--turn));
    transform-box: fill-box;
    transform-origin: 50% 50%;
    animation: drift 560ms calc(160ms + var(--at)) cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  .far,
  .near {
    transform-origin: 230px 206px;
    animation: glow 620ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  /* Its sides unfold from the page. */
  .left,
  .right {
    transform-box: fill-box;
    transform-origin: 100% 50%;
    animation: unfold 480ms 160ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  .right {
    transform-origin: 0 50%;
  }
  @keyframes glow {
    from { opacity: 0; transform: scale(0.6); }
  }
  @keyframes drift {
    from { opacity: 0; transform: translateY(26px) rotate(0); }
  }
  @keyframes unfold {
    from { transform: scaleX(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .scene * {
      animation: none;
    }
  }
  /* In one colour, as the logo is where there is no other. */
  @media (forced-colors: active) {
    .far,
    .near,
    .sheet {
      display: none;
    }
    .lantern path {
      fill: var(--ink);
    }
    .cord {
      stroke: var(--ink);
    }
  }
  /* On a white ground the page is an outline, or it would be the darkest thing there. */
  @media (forced-colors: active) and (prefers-color-scheme: light) {
    .lantern .window {
      fill: var(--violet);
    }
  }
</style>
