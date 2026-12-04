/* 결론 계산 — "지금 들어가도 되나 / 들어가 있다면 언제까지 유효한가"
 * 길게 모으는 돈: 레이더 판정별 주간 배율(백테스트 2018-02~2026-10 주간, 수수료 0.05%)
 * 단기 돌파 매매: breakout.js 결과를 사람이 읽는 문장으로
 * 브라우저(window.Decide)와 node(module.exports) 둘 다 지원. 화면 문구는 '~요'체.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  if (root) root.Decide = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function () {
  var WEIGHTS = { "대기": 0, "추세 추종": 0.5, "적립": 1.5, "정찰병": 2, "본진입": 3 };
  var DEEP = 0.65; // 실현가격의 65% — 지난 바닥(실현가격 -21~-32%)보다 깊은 선
  var KST = 9 * 3600 * 1000, DAY = 864e5, WD = ["일", "월", "화", "수", "목", "금", "토"];

  var usd = function (n) { return "$" + Math.round(n).toLocaleString("en-US"); };
  var won = function (n) { return Math.round(n).toLocaleString("ko-KR") + "원"; };
  var pct = function (x, d) { return (x > 0 ? "+" : "") + (x * 100).toFixed(d == null ? 1 : d) + "%"; };
  var gap = function (x) { return Math.abs(x * 100).toFixed(1) + "%"; }
  function krw(usdVal, ratio) { return Math.round(usdVal * ratio / 1e4).toLocaleString("ko-KR") + "만 원"; }
  function kst(t) { return new Date(t + KST); }
  function md(d) { return (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일"; }
  function mdISO(s) { var p = s.split("-"); return (+p[1]) + "월 " + (+p[2]) + "일"; }

  // 매주 월요일 오전 9시(주봉 마감) 뒤가 사는 때. 월요일 당일은 그날, 화요일부터는 다음 주 월요일.
  function nextBuy(now) {
    var k = kst(now.getTime()), dow = k.getUTCDay();
    var add = dow === 1 ? 0 : (8 - dow) % 7;
    var d = new Date(k.getTime() + add * DAY);
    return md(d) + "(" + WD[d.getUTCDay()] + ") 오전 9시부터";
  }

  function stale(asof, now) {
    if (!asof) return "아침 갱신 값을 불러오지 못했어요";
    var today = kst(now.getTime()).toISOString().slice(0, 10);
    var gap = Math.round((Date.parse(today) - Date.parse(asof)) / DAY);
    return gap >= 2 ? "아침 갱신이 " + mdISO(asof) + "에 멈췄어요. ETF 흐름·원가 값이 묵었을 수 있어요" : null;
  }

  function warnRow(o) {
    var k = "위험 신호";
    if (!o.realized || !o.price) return { k: k, v: "전체 보유자 평균 원가를 확인 못 했어요", tone: "" };
    var deep = o.realized * DEEP, ratio = o.krw;
    var deepTxt = usd(deep) + (ratio ? " (약 " + krw(deep, ratio) + ")" : "");
    var sub = "주봉 종가가 2번 연속 이 가격 아래로 마감하면 지난 바닥보다 깊은 거예요";
    var w = o.weekly || [];
    if (w.length >= 2 && w[0] < deep && w[1] < deep)
      return { k: k, v: "바닥 판단을 다시 볼 때예요", sub: "주봉 종가가 2번 연속 " + deepTxt + " 아래로 마감했어요. 지난 사이클에서 한 번도 없던 깊이예요", tone: "bad" };
    if (o.price < deep)
      return { k: k, v: "지난 바닥보다 깊어요 · 주봉 마감을 지켜봐요", sub: "기준 " + deepTxt + ". " + sub, tone: "warn" };
    if (o.price < o.realized)
      return { k: k, v: "역대 바닥 구간이에요", sub: "지금 가격이 전체 보유자 평균 원가(" + usd(o.realized) + ")보다 " + gap(o.price / o.realized - 1) + " 아래예요. 경고 기준은 " + deepTxt + "이에요. " + sub, tone: "info" };
    return { k: k, v: "아직 멀어요", sub: "경고 기준 " + deepTxt + " · 지금보다 " + gap(deep / o.price - 1) + " 아래예요. " + sub, tone: "" };
  }

  // 화면에 보이는 이름: 칩에는 할 일, 그 아래에는 시장 상태. 내부 키(대기·적립…)는 저장값·백테스트와 맞추려고 그대로 둔다.
  var LABEL = { "대기": "쉬어요", "추세 추종": "조금만 사요", "적립": "나눠서 사요", "정찰병": "더 사요", "본진입": "가장 많이 사요" };
  var STATE = {
    "대기": "싸지도 않고, 오르지도 않아요",
    "추세 추종": "비싸지만 오르는 중이에요",
    "적립": "싸지만 아직 내려가요",
    "정찰병": "싸고, 돌아서는 중이에요",
    "본진입": "싸고, 확실히 돌아섰어요"
  };
  function label(stage) { return LABEL[stage] || "판정 보류"; }
  var CHIP = { "대기": "gray", "추세 추종": "blue", "적립": "amber", "정찰병": "blue", "본진입": "green" };

  // o: {stage, cycle, trend, price, realized, weekly:[가장 최근 마감 주봉 종가, 그 전 주], krw:업비트/바이낸스 비율, base:만원|null, now}
  function long(o) {
    var rows = [];
    if (!o.stage || !(o.stage in WEIGHTS)) {
      rows.push({ k: "이번 주 사는 금액", v: "판정이 나오면 계산해요", tone: "" });
      rows.push(warnRow(o));
      return { chip: ["gray", "판정 보류"], head: "지표를 다 받지 못해서 판정을 미뤄요", rows: rows, amount: null };
    }
    var wgt = WEIGHTS[o.stage], amount = o.base ? Math.round(o.base * wgt * 10) / 10 : null;
    if (o.partial) {
      rows.push({ k: "이번 주 사는 금액", v: "새로고침 뒤 다시 확인해요", sub: "일부 지표를 받지 못해서 점수가 평소와 다르게 계산됐어요. 판정이 틀릴 수 있어요", tone: "warn" });
      rows.push(warnRow(o));
      return { chip: [CHIP[o.stage], LABEL[o.stage] + " · 일부 빠짐"], head: STATE[o.stage], rows: rows, amount: null };
    }
    rows.push({
      k: "이번 주 사는 금액",
      v: wgt === 0 ? "0원 · 사지 않아요" : amount != null ? amount.toLocaleString("ko-KR") + "만 원" : "기본 금액의 " + wgt + "배",
      sub: wgt === 0 ? null : amount != null ? "기본 " + o.base.toLocaleString("ko-KR") + "만 원 × " + wgt + "배" : "아래에 기본 금액을 넣으면 원화로 계산해요",
      tone: ""
    });
    rows.push({ k: "사는 날", v: nextBuy(o.now), sub: "그 시각 판정으로 금액이 정해져요. 판정이 바뀌면 금액도 바뀌어요", tone: "" });
    if (wgt === 0) rows.push({ k: "다시 사는 때", v: "바닥 점수가 60점을 넘으면", sub: o.cycle != null ? "지금 " + o.cycle + "점이에요" : null, tone: "" });
    else rows.push({ k: "그만 사는 때", v: "판정이 '쉬어요'로 바뀌면", sub: "이미 산 건 그대로 둬요. 과거에도 '쉬어요'에서 멈춘 쪽이 평균 매입가가 조금 더 낮았어요", tone: "" });
    rows.push(warnRow(o));
    return { chip: [CHIP[o.stage], LABEL[o.stage]], head: STATE[o.stage], rows: rows, amount: wgt === 0 ? 0 : amount };
  }

  // s: {state:"none"|"almost"|"fresh"|"holding", hi20, live, nextAt, entryDate, entry, stop, crosses}
  function short(s) {
    if (!s || !s.state) return { chip: ["gray", "판정 보류"], head: "업비트 일봉을 받지 못해서 판정을 미뤄요", rows: [] };
    var rows = [];
    if (s.state === "none" || s.state === "almost") {
      rows.push({ k: "사는 조건", v: "업비트 종가가 " + won(s.hi20) + "을 넘어서 마감",
        sub: (s.live >= s.hi20 ? "지금 가격이 이미 " + gap(s.live / s.hi20 - 1) + " 위에 있어요. 종가까지 지켜야 해요" : "지금 가격보다 " + gap(s.hi20 / s.live - 1) + " 위예요") + ". 50일 평균선도 올라야 해요", tone: "" });
      rows.push({ k: "다음 확인", v: s.nextAt, sub: "그날 일봉이 끝나는 시각이에요", tone: "" });
      return s.state === "almost"
        ? { chip: ["amber", "지금 가격이면 신호"], head: s.nextAt + "에 이 가격 위로 끝나면 매수 신호가 떠요", rows: rows }
        : { chip: ["gray", "신호 없음"], head: "아직 사는 신호가 없어요", rows: rows };
    }
    var ret = s.live / s.entry - 1;
    rows.push({ k: "산 가격", v: won(s.entry) + " · " + pct(ret), sub: mdISO(s.entryDate) + " 일봉 신호예요", tone: ret >= 0 ? "up" : "down" });
    rows.push({ k: "파는 가격", v: won(s.stop) + " 아래로 내려가면 바로", sub: "돌파한 날 저가예요. 지금보다 " + gap(s.stop / s.live - 1) + " 아래예요", tone: s.stop / s.live - 1 > -0.03 ? "warn" : "" });
    rows.push({ k: "10일 평균선 아래 마감", v: s.crosses + "/2번", sub: "2번째가 나오는 날 종가에 팔아요", tone: s.crosses >= 1 ? "warn" : "" });
    return s.state === "fresh"
      ? { chip: ["solid", "매수 신호"], head: "매수 신호가 떴어요 · 산 가격 기준으로 관리해요", rows: rows }
      : { chip: ["green", "들고 있는 중"], head: "신호가 아직 유효해요", rows: rows };
  }


  /* ---------- 이번 하락장, 과거와 비교 ----------
   * 과거 값: CoinMetrics 일별 종가·MVRV(2013~2024)로 계산한 고정값.
   * 싼 구간 = MVRV 1.2 아래(가격이 전체 보유자 평균 원가의 1.2배 아래), 평균 원가 아래 = MVRV 1 아래. */
  var PAST = [
    { n: "2013~15년", toLow: 406, dd: 85, cheapToLow: 279, under1: 304, mvMin: 0.56, toRec: 1177 },
    { n: "2017~18년", toLow: 364, dd: 84, cheapToLow: 176, under1: 140, mvMin: 0.69, toRec: 1080 },
    { n: "2021~22년", toLow: 366, dd: 77, cheapToLow: 182, under1: 179, mvMin: 0.75, toRec: 847 }
  ];
  var CHEAP_START = "2026-02-05"; // 일별 데이터가 없을 때 쓰는 값(같은 기준으로 계산)
  function days(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / DAY); }
  function range(key) { var v = PAST.map(function (p) { return p[key]; }); return [Math.min.apply(null, v), Math.max.apply(null, v)]; }
  function bar(now, lo, hi, max, rev) {
    var f = function (x) { var t = rev ? (rev - x) / (rev - max) : x / max; return Math.max(0, Math.min(100, t * 100)); };
    var a = f(lo), b = f(hi);
    return { at: f(now), lo: Math.min(a, b), hi: Math.max(a, b) };
  }
  function cnum(n) { return n.toLocaleString("ko-KR"); }

  // o: {athDate, athClose, price, today, low:{d,c}, mvNow, mv:[[날짜, MVRV]]|null}
  function cycle(o) {
    var rows = [], since = days(o.athDate, o.today);
    var r1 = range("toLow"), x;
    x = bar(since, r1[0], r1[1], Math.max(r1[1] * 1.4, since * 1.15));
    rows.push({ k: "최고가 이후 지난 날", v: cnum(since) + "일", past: "과거 바닥: " + r1[0] + "~" + r1[1] + "일",
      status: since > r1[1] ? "과거 바닥 시기를 지났어요" : since >= r1[0] ? "과거 바닥 시기예요" : "과거 바닥 시기까지 " + (r1[0] - since) + "일 남았어요",
      at: x.at, lo: x.lo, hi: x.hi });

    var dd = Math.round((1 - o.price / o.athClose) * 100), r2 = range("dd");
    var lowDd = o.low ? Math.round((1 - o.low.c / o.athClose) * 100) : null;
    x = bar(dd, r2[0], r2[1], 95);
    rows.push({ k: "최고가 대비 하락", v: "-" + dd + "%", past: "과거 바닥: -" + r2[0] + "~-" + r2[1] + "%" + (lowDd != null && lowDd > dd ? " · 이번 최저 -" + lowDd + "%(" + mdISO(o.low.d) + ")" : ""),
      status: dd < r2[0] ? "과거 바닥보다 덜 빠졌어요" : "과거 바닥만큼 빠졌어요", at: x.at, lo: x.lo, hi: x.hi });

    var mv = o.mv && o.mv.length ? o.mv.filter(function (p) { return p[0] >= o.athDate; }) : null;
    var cheapStart = CHEAP_START;
    if (mv) { for (var i = 0; i < mv.length; i++) if (mv[i][1] < 1.2) { cheapStart = mv[i][0]; break; } }
    var cheapDays = days(cheapStart, o.today), r3 = range("cheapToLow");
    x = bar(cheapDays, r3[0], r3[1], Math.max(r3[1] * 1.4, cheapDays * 1.15));
    rows.push({ k: "싼 구간에 들어온 지", v: cnum(cheapDays) + "일째", past: "과거 바닥까지: " + r3[0] + "~" + r3[1] + "일 · " + mdISO(cheapStart) + "부터",
      status: cheapDays > r3[1] ? "과거보다 길어요" : "과거 범위 안이에요", at: x.at, lo: x.lo, hi: x.hi });

    var r4 = range("under1");
    if (mv) {
      var u = mv.filter(function (p) { return p[1] < 1; }).length;
      x = bar(u, r4[0], r4[1], r4[1] * 1.25);
      rows.push({ k: "평균 원가 아래에 머문 날", v: cnum(u) + "일", past: "과거: " + r4[0] + "~" + r4[1] + "일",
        status: u < r4[0] ? "과거 바닥 구간의 초입이에요" : u <= r4[1] ? "과거 범위 안이에요" : "과거보다 길어요", at: x.at, lo: x.lo, hi: x.hi });
    } else rows.push({ k: "평균 원가 아래에 머문 날", v: "–", past: "과거: " + r4[0] + "~" + r4[1] + "일", status: "일별 데이터를 받지 못했어요", at: 0, lo: 0, hi: 0 });

    var r5 = range("mvMin");
    if (o.mvNow) {
      x = bar(o.mvNow, r5[0], r5[1], 0.45, 1.5);
      rows.push({ k: "평균 원가 대비 가격", v: o.mvNow.toFixed(2) + "배", past: "과거 바닥: " + r5[0].toFixed(2) + "~" + r5[1].toFixed(2) + "배",
        status: o.mvNow > r5[1] ? "과거 바닥보다 아직 덜 싸요" : "과거 바닥만큼 싸요", at: x.at, lo: x.lo, hi: x.hi });
    } else rows.push({ k: "평균 원가 대비 가격", v: "–", past: "과거 바닥: " + r5[0] + "~" + r5[1] + "배", status: "확인 못 했어요", at: 0, lo: 0, hi: 0 });

    var late = since > r1[1], deep = o.mvNow && o.mvNow <= r5[1];
    var summary = (late ? "날짜로는 과거 바닥 시기를 지났어요. " : "날짜로는 과거 바닥 시기 전이에요. ") +
      (deep ? "싼 정도로도 과거 바닥만큼 내려왔어요." : "싼 정도로는 과거 바닥보다 아직 덜 싸요.");
    var r6 = range("toRec");
    var foot = "최고가를 다시 넘기까지 과거에는 " + cnum(r6[0]) + "~" + cnum(r6[1]) + "일 걸렸어요. 지금 " + cnum(since) + "일째예요. 과거 세 번의 기록이지, 이렇게 된다는 예측은 아니에요.";
    return { rows: rows, summary: summary, foot: foot };
  }
  return { cycle: cycle, PAST: PAST, LABEL: LABEL, STATE: STATE, label: label, WEIGHTS: WEIGHTS, DEEP: DEEP, long: long, short: short, stale: stale, nextBuy: nextBuy, krw: krw };
});
