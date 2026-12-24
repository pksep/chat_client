<template>
  <span class="year-review-badge" aria-hidden="true">
    <span class="year-review-badge__text"><slot /></span>
  </span>
</template>

<style>
.year-review-badge {
  --badge-fill: #ecf3ff;
  --badge-text: #77a6ff;
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--badge-text);
  user-select: none;
  pointer-events: none;
}

.year-review-badge::before,
.year-review-badge::after {
  position: absolute;
  content: '';
}

.year-review-badge::before {
  left: 9px;
  top: 11.5px;
  width: 112px;
  height: 66px;
  border-radius: 15px;
  background-color: var(--badge-fill);
  transform: rotate(15deg);
}

.year-review-badge::after {
  inset: 0;
  background:
    url('../../assets/year-review/star.svg') right 0 top 14px / 37px 37px
      no-repeat,
    url('../../assets/year-review/star.svg') left 0 top 52px / 18px 18px
      no-repeat;
}

.year-review-badge__text {
  z-index: 1;
  margin-right: 14px;
  margin-top: -1px;
  font:
    700 24px/24px 'Inter Variable',
    sans-serif;
  text-align: center;
  transform: rotate(15deg);
}

:is([data-theme='dark'], .theme-dark) .year-review-badge {
  --badge-fill: #22395b;
  --badge-text: #9cbeff;
}
</style>
