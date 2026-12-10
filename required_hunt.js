(() => {
  'use strict';

  const minutesPerHunt = HuntingIncome.sessionMinutes;
  const number = new Intl.NumberFormat('ko-KR');
  let settings = HuntingIncome.loadSettings();
  let income = new HuntingIncome(settings);

  function formatMinutes(minutes, hasCost) {
    const units = [[minutes / 1440n, '일'], [minutes / 60n % 24n, '시간'], [minutes % 60n, '분']];
    return units.filter(([value]) => value > 0n)
      .map(([value, unit]) => `${number.format(value)}${unit}`).join(' ') || (hasCost ? '1분 미만' : '0분');
  }

  class RequiredHunt extends HTMLElement {
    static observedAttributes = ['meso'];

    connectedCallback() {
      if (!this.count) {
        this.innerHTML = `<span class="required-hunt-total">
          <a class="required-hunt-label" href="hunting_calc.html#hunting-settings" title="사냥 설정"><img src="icons/craft/소형재물획득의비약.webp" width="20" height="20" alt="">필요 재획</a>
          <strong class="required-hunt-count"></strong>
          <small class="required-hunt-note"><span class="required-hunt-continuous">메제 없이</span> <span class="required-hunt-time"></span></small>
        </span>
        <span class="required-hunt-cap">
          <span class="required-hunt-note">메제 시 종료</span>
          <strong class="required-hunt-days"></strong>
          <small class="required-hunt-note required-hunt-schedule" hidden></small>
        </span>`;
        this.count = this.querySelector('.required-hunt-count');
        this.time = this.querySelector('.required-hunt-time');
        this.continuous = this.querySelector('.required-hunt-continuous');
        this.cap = this.querySelector('.required-hunt-cap');
        this.days = this.querySelector('.required-hunt-days');
        this.schedule = this.querySelector('.required-hunt-schedule');
      }
      this.render();
    }

    attributeChangedCallback(name, previous, value) {
      if (previous !== value && this.count) this.render();
    }

    render() {
      const amount = this.getAttribute('meso')?.trim();
      const meso = /^\d+$/.test(amount) ? BigInt(amount) : amount ? Number(amount) : NaN;
      this.hidden = (typeof meso !== 'bigint' && !Number.isFinite(meso)) || meso < 0;
      if (this.hidden) return;

      const sessions = income.sessionsFor(meso);
      const estimate = income.scheduleFor(meso);
      this.continuous.hidden = this.cap.hidden = estimate === null;
      if (estimate === null) {
        this.count.textContent = '—';
        this.time.textContent = '사냥 수입 0메소';
        return;
      }

      const { minutes, days, dailyMinutes, lastDayMinutes } = estimate;
      this.count.textContent = `${number.format(sessions)}재획`;
      this.time.textContent = formatMinutes(minutes, days > 0n);
      this.days.textContent = days === 0n ? '0일' : `${number.format(days)}일차 달성`;
      this.schedule.hidden = days <= 1n;
      if (days > 1n) {
        this.schedule.textContent = `하루 ${formatMinutes(dailyMinutes, true)} · 마지막 날 ${formatMinutes(lastDayMinutes, true)}`;
      }
    }
  }

  class RequiredHuntBasis extends HTMLElement {
    connectedCallback() {
      if (!this.firstElementChild) {
        this.innerHTML = '<details class="ux-details"><summary>재획 환산 기준</summary>' +
          '<p class="ux-hint"></p><p class="ux-hint"></p><ul class="ux-hint"><li></li><li></li></ul>' +
          '<a href="hunting_calc.html#hunting-settings">사냥 설정</a> · ' +
          '<a href="https://maplestory.nexon.com/news/update/737?page=7">필드 메소 획득 제한 안내</a></details>';
      }
      this.render();
    }

    render() {
      const tenThousands = meso => `${number.format(Math.round(meso / 10_000))}만 메소`;
      const { rewards, fragmentPrice } = income;
      const [conditions, estimate] = this.querySelectorAll('p');
      const [method, cap] = this.querySelectorAll('li');
      conditions.textContent = `1재획은 ${minutesPerHunt}분입니다. 현재 설정은 ${settings.monster}레벨 몬스터 ${number.format(rewards.kills)}마리 처치, 아획 +${number.format(rewards.effectiveDrop)}%, 최종 메획 +${number.format((rewards.mesoMultiplier - 1) * 100)}%입니다.`;
      estimate.textContent = `1재획 기대 수입은 약 ${tenThousands(income.sessionMeso)}입니다. 사냥 메소 ${tenThousands(rewards.meso)}` +
        (fragmentPrice ? `에 솔 에르다 조각 약 ${rewards.fragments.toFixed(2)}개의 판매액을 더합니다. 조각 판매가는 개당 ${number.format(fragmentPrice)}메소입니다.` : '를 반영합니다.');
      method.textContent = '필요 재획 · 올림 / 연속 사냥 시간 · 분 단위 반올림';
      const limit = HuntingIncome.dailyPureMesoLimit;
      cap.textContent = `메제 시 종료 · 290레벨 캐릭터의 일일 순메소 ${Math.floor(limit / 100_000_000)}억 ${number.format(limit % 100_000_000 / 10_000)}만 도달 후 다음 날 재개`;
    }
  }

  customElements.define('required-hunt', RequiredHunt);
  customElements.define('required-hunt-basis', RequiredHuntBasis);

  function refresh() {
    settings = HuntingIncome.loadSettings();
    income = new HuntingIncome(settings);
    document.querySelectorAll('required-hunt, required-hunt-basis').forEach(element => element.render());
  }
  window.addEventListener('storage', event => {
    if (event.key === HuntingIncome.storageKey || event.key === null) refresh();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
})();
