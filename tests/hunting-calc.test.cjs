const {test} = require('node:test');
const assert = require('node:assert/strict');
const {calculate} = require('../hunting_calc.js');
const HuntingIncome = require('../hunting_income.js');
const base = {drop:200,mobs:38,meso:100,monster:260,sixMinuteKills:''};
test('30분 기본: 240젠 전부 처치, 로그식, 메소 최소·기대·최대',()=>{
  const r=calculate(base);
  assert.equal(r.kills,9120); assert.equal(r.measured,false);
  assert.ok(Math.abs(r.fragments-8.134221230877595)<1e-9);
  assert.deepEqual([r.pureLow,r.pure,r.pureHigh],[14227200,17784000,21340800]);
  assert.deepEqual([r.low,r.meso,r.high],[28454400,35568000,42681600]);
});
test('6분 실측값은 맵 마릿수보다 우선하고 0과 빈 입력을 구분',()=>{
  assert.equal(calculate({...base,sixMinuteKills:1500}).kills,7500);
  assert.equal(calculate({...base,mobs:undefined,sixMinuteKills:1500}).kills,7500);
  assert.equal(calculate({...base,sixMinuteKills:0}).kills,0);
  assert.equal(calculate({...base,sixMinuteKills:null}).kills,9120);
  assert.equal(calculate({...base,sixMinuteKills:undefined}).kills,9120);
});
test('아획 0·60·66·67·200%의 주머니 확률과 순수 메소에 반영',()=>{
  for (const [drop,probability] of [[0,.6],[60,.96],[66,.996],[67,1],[200,1]]) {
    const r=calculate({...base,drop});
    assert.ok(Math.abs(r.bag-probability)<1e-12);
    assert.ok(Math.abs(r.pure-17784000*probability)<1e-6);
    assert.ok(Math.abs(r.low-28454400*probability)<1e-6);
    assert.ok(Math.abs(r.high-42681600*probability)<1e-6);
  }
});
test('메획은 순수 메소·조각에 영향 없고 일일 상한은 적용하지 않음',()=>{
  const a=calculate({...base,meso:0}), b=calculate({...base,meso:200});
  assert.equal(a.pure,b.pure); assert.equal(a.fragments,b.fragments);
  assert.equal(b.meso,a.meso*3);
  assert.ok(calculate({...base,sixMinuteKills:100000}).pure>150000000);
  assert.equal(calculate({...base,monster:259}).fragments,0);
});
test('재물비와 유니온은 드랍에 합연산하고 재물비의 메소 효과는 마지막에 곱한다', () => {
  const settings = { ...HuntingIncome.defaults, ...base, drop: 0 };
  const income = new HuntingIncome(settings);
  assert.equal(income.rewards.effectiveDrop, 70);
  assert.equal(income.rewards.bag, 1);
  assert.equal(income.rewards.mesoMultiplier, 3);
  assert.deepEqual([income.rewards.low, income.rewards.meso, income.rewards.high], [42681600, 53352000, 64022400]);
  assert.ok(Math.abs(income.rewards.fragments - 9120 * 0.000425 * (1 + Math.log1p(0.7))) < 1e-12);

  const noElixir = calculate({ ...settings, buffs: { ...settings.buffs, wealthElixir: false } });
  assert.equal(noElixir.effectiveDrop, 50);
  assert.ok(Math.abs(noElixir.bag - 0.9) < 1e-12);
  assert.equal(noElixir.mesoMultiplier, 2.5);
  const noLuck = calculate({ ...settings, buffs: { ...settings.buffs, unionLuck: false } });
  assert.equal(noLuck.effectiveDrop, 20);
  assert.equal(noLuck.mesoMultiplier, 3);
  const noWealth = calculate({ ...settings, buffs: { ...settings.buffs, unionWealth: false } });
  assert.equal(noWealth.effectiveDrop, 70);
  assert.equal(noWealth.mesoMultiplier, 2.4);
});
test('30분 재획 수입에는 설정한 조각 판매가를 적용한다', () => {
  const income = new HuntingIncome(HuntingIncome.defaults);
  assert.equal(HuntingIncome.sessionMinutes, 30);
  assert.equal(income.rewards.meso, 62640000);
  assert.equal(income.fragmentMeso, income.rewards.fragments * 6500000);
  assert.equal(income.sessionMeso, income.rewards.meso + income.fragmentMeso);
  assert.equal(income.sessionsFor(1000000000), 9n);
  assert.throws(() => new HuntingIncome({ ...HuntingIncome.defaults, fragmentPrice: -1 }), RangeError);
});
test('필요 재획은 30분 단위로 올림하며 장신구의 큰 정수 금액도 보존한다', () => {
  const income = new HuntingIncome({ ...HuntingIncome.defaults, fragmentPrice: 0 });
  assert.equal(income.sessionMeso, 62640000);
  assert.equal(income.sessionsFor(1000000000), 16n);
  assert.equal(income.sessionsFor(62640000), 1n);
  assert.equal(income.sessionsFor(62640000.01), 2n);
  const largeCount = 99999999999999999999n;
  const largeCost = BigInt(income.sessionMeso) * largeCount;
  assert.equal(income.sessionsFor(largeCost), largeCount);
  assert.equal(income.sessionsFor(largeCost + 1n), largeCount + 1n);
  assert.equal(income.sessionsFor(Infinity), null);
  const empty = new HuntingIncome({ ...HuntingIncome.defaults, sixMinuteKills: 0 });
  assert.equal(empty.sessionsFor(0), 0n);
  assert.equal(empty.sessionsFor(1), null);
});
test('메제는 순메소 기준, 사냥 수입에는 버프와 조각 판매액 반영', () => {
  const income = new HuntingIncome(HuntingIncome.defaults);
  assert.deepEqual(income.scheduleFor(30000000000n), {
    minutes: 7266n, days: 25n, dailyMinutes: 302n, lastDayMinutes: 25n
  });

  const mesoOnly = new HuntingIncome({ ...HuntingIncome.defaults, fragmentPrice: 0 });
  const dailyIncome = 630000000n;
  assert.equal(mesoOnly.scheduleFor(dailyIncome).days, 1n);
  assert.equal(mesoOnly.scheduleFor(dailyIncome + 1n).days, 2n);
  assert.equal(mesoOnly.scheduleFor(dailyIncome + 1n).lastDayMinutes, 0n);
  assert.equal(mesoOnly.scheduleFor(dailyIncome * 10000000000000000n).days, 10000000000000000n);
  assert.equal(mesoOnly.scheduleFor(0).days, 0n);
  assert.equal(new HuntingIncome({ ...HuntingIncome.defaults, sixMinuteKills: 0 }).scheduleFor(1), null);
});
test('음수·소수 마릿수·범위 밖 입력 거부',()=>{
  for(const invalid of [{drop:NaN},{meso:-1},{monster:301},{monster:260.5},{mobs:1.5},{sixMinuteKills:-1},{sixMinuteKills:1.5},{sixMinuteKills:Infinity}]) assert.throws(()=>calculate({...base,...invalid}),RangeError);
});

test('상위 확률은 동률 포함 이항분포 상측 확률',()=>{
  const {upperTail}=require('../hunting_calc.js');
  assert.equal(upperTail(10,.5,0),1);
  assert.ok(Math.abs(upperTail(10,.5,5)-638/1024)<1e-14);
  assert.ok(Math.abs(upperTail(10,.5,10)-1/1024)<1e-14);
  assert.equal(upperTail(10,.5,11),0);
  assert.equal(upperTail(0,0,0),1);
  assert.equal(upperTail(0,0,1),0);
  assert.equal(upperTail(10,1,10),1);
  assert.equal(upperTail(10,0,1),0);
  assert.throws(()=>upperTail(10,.5,-1),RangeError);
});
test('낮은 드랍률과 큰 처치 수에서도 확률 안정성 유지',()=>{
  const {upperTail}=require('../hunting_calc.js');
  const p=.000425*(1+Math.log(3)), n=9120;
  assert.ok(Math.abs(upperTail(n,p,1)-(-Math.expm1(n*Math.log1p(-p))))<1e-13);
  const rare=upperTail(n,p,60);
  assert.ok(rare>0 && rare<1e-20);
  assert.ok(upperTail(n,p,12)<upperTail(n,p,8));
  const large=upperTail(2400000,.002,4800);
  assert.ok(large>.49 && large<.51);
});
