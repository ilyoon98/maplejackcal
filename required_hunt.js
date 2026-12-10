(() => {
  'use strict';

  const settings = { monster: 290, mobs: 40, meso: 100, drop: 200 };
  const minutesPerHunt = 30;
  const fragmentPrice = 6_500_000;
  const dailyPureMesoLimit = 210_000_000; // 레벨 290 캐릭터 기준
  const rewards = HuntingCalc.calculate(settings);
  const income = rewards.meso + rewards.fragments * fragmentPrice;
  const huntsToLimit = dailyPureMesoLimit / rewards.pure;
  const dailyIncome = huntsToLimit * income;
  const number = new Intl.NumberFormat('ko-KR');

  function formatMinutes(duration) {
    if (duration > 0 && duration < 1) return '1분 미만';

    const minutes = Math.round(duration);
    const units = [[Math.floor(minutes / 1440), '일'], [Math.floor(minutes / 60) % 24, '시간'], [minutes % 60, '분']];
    return units.filter(([value]) => value > 0)
      .map(([value, unit]) => `${number.format(value)}${unit}`).join(' ') || '0분';
  }

  class RequiredHunt extends HTMLElement {
    static observedAttributes = ['meso'];

    connectedCallback() {
      if (!this.count) {
        this.innerHTML = `<span class="required-hunt-total">
          <span class="required-hunt-label"><img src="icons/craft/소형재물획득의비약.webp" width="20" height="20" alt="">필요 재획</span>
          <strong class="required-hunt-count"></strong>
          <small class="required-hunt-note">메제 없이 <span class="required-hunt-time"></span></small>
        </span>
        <span class="required-hunt-cap">
          <span class="required-hunt-note">메제 시 종료</span>
          <strong class="required-hunt-days"></strong>
          <small class="required-hunt-note required-hunt-schedule" hidden></small>
        </span>`;
        this.count = this.querySelector('.required-hunt-count');
        this.time = this.querySelector('.required-hunt-time');
        this.days = this.querySelector('.required-hunt-days');
        this.schedule = this.querySelector('.required-hunt-schedule');
      }
      this.render();
    }

    attributeChangedCallback(name, previous, value) {
      if (previous !== value && this.count) this.render();
    }

    render() {
      const amount = this.getAttribute('meso');
      const meso = amount?.trim() ? Number(amount) : NaN;
      this.hidden = !Number.isFinite(meso) || meso < 0;
      if (this.hidden) return;

      const sessions = Math.round(meso / income);
      this.count.textContent = `${number.format(sessions)}재획`;
      this.time.textContent = formatMinutes(meso / income * minutesPerHunt);

      const days = Math.ceil(meso / dailyIncome);
      this.days.textContent = days === 0 ? '0일' : `${number.format(days)}일차 달성`;
      this.schedule.hidden = days <= 1;
      if (days > 1) {
        const lastDayMeso = meso - (days - 1) * dailyIncome;
        const dailyTime = formatMinutes(huntsToLimit * minutesPerHunt);
        const lastDayTime = formatMinutes(lastDayMeso / income * minutesPerHunt);
        this.schedule.textContent = `하루 ${dailyTime} · 마지막 날 ${lastDayTime}`;
      }
    }
  }

  class RequiredHuntBasis extends HTMLElement {
    connectedCallback() {
      const formatMeso = meso => {
        const man = Math.round(meso / 10_000);
        const units = [[Math.floor(man / 10_000), '억'], [man % 10_000, '만']];
        return units.filter(([value]) => value > 0)
          .map(([value, unit]) => `${number.format(value)}${unit}`).join(' ') + ' 메소';
      };
      this.innerHTML = `<details class="ux-details">
        <summary>재획 환산 기준</summary>
        <p class="ux-hint">1재획은 ${settings.monster}레벨 몬스터를 1젠에 ${settings.mobs}마리씩 ${minutesPerHunt}분 사냥할 때의 기대 수익입니다. 메획 ${settings.meso}%와 아획 ${settings.drop}%를 적용합니다.</p>
        <p class="ux-hint">1재획 기대 수익은 약 ${formatMeso(income)}입니다. 사냥 메소 ${formatMeso(rewards.meso)}와 솔 에르다 조각 약 ${rewards.fragments.toFixed(2)}개의 판매액을 합산합니다. 조각 판매가는 개당 ${formatMeso(fragmentPrice)}입니다.</p>
        <ul class="ux-hint">
          <li>필요 재획 · 정수 반올림</li>
          <li>메제 없이 · 기대 수익으로 환산한 연속 사냥 시간, 분 단위 반올림</li>
          <li>메제 시 종료 · 290레벨 캐릭터, 일일 순메소 ${formatMeso(dailyPureMesoLimit)} 도달 후 다음 날 재개</li>
        </ul>
        <a href="hunting_calc.html">아이템 획득량 계산기</a>
        <a href="https://maplestory.nexon.com/news/update/737?page=7">필드 메소 획득 제한 안내</a>
      </details>`;
    }
  }

  customElements.define('required-hunt', RequiredHunt);
  customElements.define('required-hunt-basis', RequiredHuntBasis);
})();
