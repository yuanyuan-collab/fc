/* =========================================================
 * 极简风测试 H5 引擎
 * - 数据驱动：data/<id>.json（每个测试独立）
 * - 首屏不预渲染任何测试文案，数据就绪后一次性展示
 * - 支持综合评分 + 多维度评分
 * - Canvas 生成带二维码的极简分享图
 * ========================================================= */
(function () {
  'use strict';

  var QUIZ_ID = new URLSearchParams(location.search).get('quiz') || 'otherworld-talent';
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    quiz: null,
    current: 0,
    scores: {},
    answers: [],
    locked: false,
    charmScore: 0,
    dims: []
  };

  /* ---------- 配置文案（避免把某个测试的文案写死） ---------- */
  function label(key, fallback) {
    var L = (state.quiz && state.quiz.labels) || {};
    var v = L[key];
    return (v === undefined || v === null || v === '') ? fallback : v;
  }

  /* ---------- 屏幕切换 ---------- */
  function showScreen(name) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) screens[i].classList.remove('active');
    var el = $('screen-' + name);
    if (el) el.classList.add('active');
  }

  /* ---------- 主题注入 ---------- */
  function applyTheme(theme) {
    if (!theme) return;
    var r = document.documentElement.style;
    var map = {
      '--bg': theme.bg,
      '--primary': theme.primary,
      '--accent': theme.accent,
      '--surface': theme.surface,
      '--surface-strong': theme.surfaceStrong,
      '--line': theme.line,
      '--card-bg': theme.cardBg,
      '--card-shadow': theme.cardShadow,
      '--btn-bg': theme.btnBg,
      '--btn-text': theme.btnText,
      '--text-main': theme.textMain,
      '--text-sub': theme.textSub
    };
    Object.keys(map).forEach(function (k) {
      if (map[k]) r.setProperty(k, map[k]);
    });
    // 移动端浏览器地址栏配色
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && theme.bg && theme.bg.charAt(0) === '#') meta.setAttribute('content', theme.bg);

    // 风格标记（如 guofeng 会启用额外的国风纹理）
    var app = document.getElementById('app');
    if (app) app.setAttribute('data-style', theme.style || '');
  }

  /* ---------- 首页 ---------- */
  function initHome() {
    var q = state.quiz;
    document.title = q.title;

    $('home-emoji').textContent = q.emoji || '';
    $('home-emoji').hidden = !q.emoji;
    $('home-title').textContent = q.title || '';
    $('home-subtitle').textContent = q.subtitle || '';
    $('home-desc').textContent = q.description || '';
    $('btn-start-text').textContent = label('startBtn', '开始测试');
    $('swipe-hint').textContent = label('swipeHint', '点选作答 · 左右滑动切换');
    $('loading-text').textContent = label('loadingText', '正在计算');

    var base = 12000 + Math.floor(Math.random() * 3000);
    var played = parseInt(localStorage.getItem('played_' + q.id) || '0', 10);
    var tip = document.querySelector('.home-tip');
    if (tip) tip.innerHTML = (base + played).toLocaleString() + ' ' + label('homeTip', '人已完成');
  }

  /* ---------- 答题 ---------- */
  function startQuiz() {
    if (state.quiz.mode === 'birthchart') {
      renderForm();
      showScreen('form');
      return;
    }
    state.current = 0;
    state.scores = {};
    state.answers = new Array(state.quiz.questions.length).fill(-1);
    showScreen('quiz');
    renderQuestion(0, null);
  }

  /* ---------- 出生信息表单（星盘模式） ---------- */
  var ZODIAC_ORDER = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
    'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];

  function renderForm() {
    var f = state.quiz.form || {};
    $('form-title').textContent = f.title || '填写信息';
    $('form-note').textContent = f.note || '';
    $('btn-submit').textContent = f.submitText || '生成';
    $('form-tip').textContent = '';

    var box = $('form-fields');
    box.innerHTML = '';
    (f.fields || []).forEach(function (field) {
      var wrap = document.createElement('div');
      wrap.className = 'form-field';

      var lab = document.createElement('label');
      lab.className = 'form-label';
      lab.setAttribute('for', 'f-' + field.key);
      lab.textContent = field.label + (field.required ? '' : ' · 选填');

      var input = document.createElement('input');
      input.id = 'f-' + field.key;
      input.name = field.key;
      input.type = field.type || 'text';
      input.className = 'form-input';
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.maxlength) input.maxLength = field.maxlength;

      wrap.appendChild(lab);
      wrap.appendChild(input);
      box.appendChild(wrap);
    });
  }

  // 太阳星座：按公历日期区间判定
  function getSunKey(m, d) {
    var v = m * 100 + d;
    if (v >= 1222 || v <= 119) return 'capricorn';
    if (v <= 218) return 'aquarius';
    if (v <= 320) return 'pisces';
    if (v <= 419) return 'aries';
    if (v <= 520) return 'taurus';
    if (v <= 621) return 'gemini';
    if (v <= 722) return 'cancer';
    if (v <= 822) return 'leo';
    if (v <= 922) return 'virgo';
    if (v <= 1023) return 'libra';
    if (v <= 1122) return 'scorpio';
    return 'sagittarius';
  }

  // 上升星座：简化推算（日出 6 点同太阳星座，每 2 小时进一位），仅供娱乐
  function getRisingKey(sunKey, hour) {
    var idx = ZODIAC_ORDER.indexOf(sunKey);
    if (idx < 0) return sunKey;
    var h = (typeof hour === 'number' && !isNaN(hour)) ? hour : 12;
    var offset = Math.floor(((h - 6 + 24) % 24) / 2);
    return ZODIAC_ORDER[(idx + offset) % 12];
  }

  function submitForm() {
    var bdEl = document.getElementById('f-birthday');
    var nameEl = document.getElementById('f-name');
    var btEl = document.getElementById('f-birthtime');
    var bpEl = document.getElementById('f-birthplace');
    var tip = $('form-tip');

    var bd = (bdEl && bdEl.value) || '';
    if (!bd) {
      tip.textContent = '请先填写出生日期';
      return;
    }
    var parts = bd.split('-');
    var m = parseInt(parts[1], 10);
    var d = parseInt(parts[2], 10);
    if (!m || !d) {
      tip.textContent = '出生日期格式不对，请重新选择';
      return;
    }

    var sunKey = getSunKey(m, d);
    var hour = null;
    if (btEl && btEl.value) hour = parseInt(btEl.value.split(':')[0], 10);
    if (isNaN(hour)) hour = null;

    state.resultKey = sunKey;
    state.chart = {
      name: (nameEl && nameEl.value.trim()) || '',
      birthday: bd,
      hour: hour,
      place: (bpEl && bpEl.value.trim()) || '',
      sun: sunKey,
      rising: getRisingKey(sunKey, hour),
      risingEstimated: hour === null
    };

    var r = state.quiz.results[sunKey];
    state.charmScore = (r && typeof r.score === 'number') ? r.score : 85;

    var played = parseInt(localStorage.getItem('played_' + state.quiz.id) || '0', 10);
    localStorage.setItem('played_' + state.quiz.id, String(played + 1));

    showScreen('loading');
    setTimeout(renderResult, 1200);
  }

  function renderQuestion(index, direction) {
    var q = state.quiz.questions[index];
    var card = $('question-card');
    card.className = 'question-card';
    if (direction === 'next') card.classList.add('slide-in-left');
    else if (direction === 'prev') card.classList.add('slide-in-right');

    var total = state.quiz.questions.length;
    $('quiz-step').textContent = (index + 1) + ' / ' + total;
    var pct = Math.round(((index + 1) / total) * 100);
    $('quiz-pct').textContent = pct + '%';
    $('progress-bar').style.width = pct + '%';

    $('q-num').textContent = String(index + 1).padStart(2, '0');
    $('q-text').textContent = q.text;

    var box = $('options');
    box.innerHTML = '';
    var letters = ['A', 'B', 'C', 'D', 'E', 'F'];
    q.options.forEach(function (opt, i) {
      var btn = document.createElement('button');
      btn.className = 'option';
      var letter = document.createElement('span');
      letter.className = 'opt-letter';
      letter.textContent = letters[i];
      var txt = document.createElement('span');
      txt.textContent = opt.text;
      btn.appendChild(letter);
      btn.appendChild(txt);
      btn.addEventListener('click', function () { pickOption(i, btn); });
      box.appendChild(btn);
    });
    state.locked = false;
  }

  function pickOption(optIndex, btn) {
    if (state.locked) return;
    state.locked = true;
    btn.classList.add('picked');
    state.answers[state.current] = optIndex;
    if (navigator.vibrate) navigator.vibrate(12);

    setTimeout(function () {
      var total = state.quiz.questions.length;
      if (state.current < total - 1) goQuestion(state.current + 1, 'next');
      else finishQuiz();
    }, 300);
  }

  function goQuestion(index, direction) {
    var card = $('question-card');
    card.classList.add(direction === 'next' ? 'slide-out-left' : 'slide-out-right');
    setTimeout(function () {
      state.current = index;
      renderQuestion(index, direction);
    }, 190);
  }

  /* ---------- 滑动翻页 ---------- */
  function bindSwipe() {
    var body = $('quiz-body');
    var startX = 0, startY = 0, tracking = false;

    body.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });

    body.addEventListener('touchend', function (e) {
      if (!tracking) return;
      tracking = false;
      if (state.locked) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      var total = state.quiz.questions.length;
      if (dx < 0 && state.current < total - 1 && state.answers[state.current] !== -1) {
        goQuestion(state.current + 1, 'next');
      } else if (dx > 0 && state.current > 0) {
        goQuestion(state.current - 1, 'prev');
      }
    }, { passive: true });
  }

  /* ---------- 结算 ---------- */
  function finishQuiz() {
    var scores = {};
    state.quiz.questions.forEach(function (q, qi) {
      var opt = q.options[state.answers[qi]];
      if (!opt || !opt.scores) return;
      Object.keys(opt.scores).forEach(function (key) {
        scores[key] = (scores[key] || 0) + opt.scores[key];
      });
    });
    state.scores = scores;

    if (state.quiz.matrix && state.quiz.matrix.results) {
      // 向量模式：找与作答向量最接近的结果
      state.resultKey = matchByVector();
    } else {
      // 计分模式：最高分者，平分取定义顺序靠前者
      var best = null, bestVal = -1;
      Object.keys(state.quiz.results).forEach(function (key) {
        var v = scores[key] || 0;
        if (v >= bestVal) { bestVal = v; best = key; }
      });
      state.resultKey = best;
    }

    // 综合分：基于每个选项的 charm 值（1-10）
    var totalCharm = 0, cnt = 0;
    state.quiz.questions.forEach(function (q, qi) {
      var opt = q.options[state.answers[qi]];
      if (!opt) return;
      totalCharm += (typeof opt.charm === 'number' ? opt.charm : 8);
      cnt++;
    });
    var avg = cnt ? totalCharm / cnt : 0;
    state.charmScore = Math.max(1, Math.min(100, Math.round(avg * 10)));

    // 维度分：由类型得分按权重推导
    state.dims = computeDims(state.charmScore);

    var played = parseInt(localStorage.getItem('played_' + state.quiz.id) || '0', 10);
    localStorage.setItem('played_' + state.quiz.id, String(played + 1));

    showScreen('loading');
    setTimeout(renderResult, 1100);
  }

  // 向量匹配：把作答转成「相对每题均值的偏好偏移」，再与名人偏移做余弦相似度比较
  // （直接用平均向量会趋中，导致少数「中性」名人通吃）
  function matchByVector() {
    var q = state.quiz;
    var keys = Object.keys(q.matrix.results);
    var firstKey = keys[0];
    var dims = (q.matrix.dimensions || []).length || (q.matrix.results[firstKey] || []).length;
    var off = new Array(dims).fill(0);
    var n = 0;

    q.questions.forEach(function (qq, qi) {
      var ai = state.answers[qi];
      if (ai < 0) return;
      var opt = qq.options[ai];
      if (!opt || !opt.vector) return;
      var mean = new Array(dims).fill(0);
      qq.options.forEach(function (o) {
        for (var i = 0; i < dims; i++) mean[i] += (o.vector[i] || 0);
      });
      for (var i = 0; i < dims; i++) {
        mean[i] /= qq.options.length;
        off[i] += (opt.vector[i] || 0) - mean[i];
      }
      n++;
    });
    if (!n) return firstKey;
    for (var j = 0; j < dims; j++) off[j] /= n;

    // 全体名人的均值中心
    var rMean = new Array(dims).fill(0);
    keys.forEach(function (k) {
      var rv = q.matrix.results[k];
      for (var i = 0; i < dims; i++) rMean[i] += (rv[i] || 0);
    });
    for (var m = 0; m < dims; m++) rMean[m] /= keys.length;

    var norm = 0;
    for (var a = 0; a < dims; a++) norm += off[a] * off[a];
    norm = Math.sqrt(norm) || 1;

    var best = null, bestCos = -Infinity;
    keys.forEach(function (k) {
      var rv = q.matrix.results[k];
      var dot = 0, rn = 0;
      for (var i = 0; i < dims; i++) {
        var rvOff = (rv[i] || 0) - rMean[i];
        dot += off[i] * rvOff;
        rn += rvOff * rvOff;
      }
      rn = Math.sqrt(rn) || 1;
      var cos = dot / (norm * rn);
      if (cos > bestCos) { bestCos = cos; best = k; }
    });
    return best;
  }

  function computeDims(charmScore) {    var q = state.quiz;
    if (!q.dimensions || !q.dimensions.length) return [];
    return q.dimensions.map(function (dim) {
      var actual = 0, max = 0;
      q.questions.forEach(function (qq, qi) {
        var bestOpt = 0;
        qq.options.forEach(function (opt) {
          var v = 0;
          Object.keys(dim.weights).forEach(function (k) {
            v += (opt.scores[k] || 0) * dim.weights[k];
          });
          if (v > bestOpt) bestOpt = v;
        });
        max += bestOpt;
        var chosen = qq.options[state.answers[qi]];
        if (chosen) {
          Object.keys(dim.weights).forEach(function (k) {
            actual += (chosen.scores[k] || 0) * dim.weights[k];
          });
        }
      });
      var ratio = max > 0 ? actual / max : 0.6;
      var score = Math.round(charmScore * (0.86 + ratio * 0.3));
      score = Math.max(1, Math.min(100, score));
      return { name: dim.name, score: score, ratio: ratio };
    });
  }

  /* ---------- 结果页 ---------- */
  function renderResult() {
    var q = state.quiz;
    var r = q.results[state.resultKey];

    var badgeText = label('resultBadge', '测试结果');
    if (state.chart && state.chart.name) badgeText = state.chart.name + ' 的 2027';
    $('result-badge').textContent = badgeText;
    $('result-emoji').textContent = r.emoji || '';
    $('result-emoji').hidden = !r.emoji;
    $('result-name').textContent = r.name;
    $('result-tagline').textContent = r.tagline ? '「' + r.tagline + '」' : '';
    $('result-desc').textContent = r.description;

    var traitsBox = $('result-traits');
    traitsBox.innerHTML = '';
    (r.traits || []).forEach(function (t) {
      var tag = document.createElement('span');
      tag.className = 'trait-tag';
      tag.textContent = t;
      traitsBox.appendChild(tag);
    });

    var skillsBox = $('result-skills');
    skillsBox.innerHTML = '';
    if (r.skills && r.skills.length) {
      var heading = document.createElement('div');
      heading.className = 'skills-heading';
      heading.textContent = label('skillsHeading', '详细解析');
      skillsBox.appendChild(heading);
      r.skills.forEach(function (s, i) {
        var item = document.createElement('div');
        item.className = 'skill-item';
        item.innerHTML =
          '<div class="skill-icon">0' + (i + 1) + '</div>' +
          '<div><div class="skill-name">' + s.name + '</div>' +
          '<div class="skill-desc">' + s.desc + '</div></div>';
        skillsBox.appendChild(item);
      });
    }

    // 月度提示（星盘模式可选）
    var monthsBox = $('result-months');
    if (r.months && r.months.length) {
      monthsBox.hidden = false;
      var mHtml = '<div class="skills-heading">每月提示</div>';
      r.months.forEach(function (m) {
        mHtml += '<div class="month-row"><span class="month-label">' + m.month +
          '</span><span class="month-text">' + m.text + '</span></div>';
      });
      monthsBox.innerHTML = mHtml;
    } else {
      monthsBox.hidden = true;
      monthsBox.innerHTML = '';
    }

    // 关键时间节点
    var timelineBox = $('result-timeline');
    if (r.timeline && r.timeline.length) {
      timelineBox.hidden = false;
      var tHtml = '<div class="skills-heading">关键时间节点</div>';
      r.timeline.forEach(function (t) {
        tHtml += '<div class="timeline-item"><div class="timeline-when">' + t.when +
          '</div><div class="timeline-text">' + t.text + '</div></div>';
      });
      timelineBox.innerHTML = tHtml;
    } else {
      timelineBox.hidden = true;
      timelineBox.innerHTML = '';
    }

    // 注意事项（星盘等模式可选）
    var cautionsBox = $('result-cautions');
    if (r.cautions && r.cautions.length) {
      cautionsBox.hidden = false;
      var cHtml = '<div class="skills-heading">需要注意</div>';
      r.cautions.forEach(function (c) {
        cHtml += '<div class="caution-item">' + c + '</div>';
      });
      cautionsBox.innerHTML = cHtml;
    } else {
      cautionsBox.hidden = true;
      cautionsBox.innerHTML = '';
    }

    if (state.chart && state.chart.rising) {
      // 星盘模式：展示上升星座
      var risingResult = q.results[state.chart.rising];
      var risingName = risingResult ? risingResult.name : '';
      var risingDesc = (q.rising && q.rising[state.chart.rising]) || '';
      $('result-soulmate').innerHTML =
        label('soulmatePrefix', '上升星座') + '：<b>' + risingName + '</b>' +
        (risingDesc ? '<div class="rising-note">' + risingDesc +
          (state.chart.risingEstimated ? '（未填出生时间，此为估算）' : '') + '</div>' : '');
      $('result-soulmate').hidden = false;
    } else if (r.soulmate) {
      $('result-soulmate').innerHTML =
        label('soulmatePrefix', '最匹配') + '：<b>' + r.soulmate + '</b>';
      $('result-soulmate').hidden = false;
    } else {
      $('result-soulmate').hidden = true;
    }

    // 评分模块：只有配置了分数才展示
    var block = $('score-block');
    if (q.dimensions && q.dimensions.length) {
      block.hidden = false;
      $('score-num').textContent = state.charmScore;
      $('score-caption').textContent = label('scoreCaption', '综合评分');

      var dimsBox = $('dims');
      dimsBox.innerHTML = '';
      state.dims.forEach(function (d) {
        var row = document.createElement('div');
        row.className = 'dim-row';
        row.innerHTML =
          '<div class="dim-head"><span>' + d.name + '</span><b>' + d.score + '</b></div>' +
          '<div class="dim-track"><div class="dim-fill"></div></div>';
        dimsBox.appendChild(row);
      });
      // 下一帧再触发宽度动画
      requestAnimationFrame(function () {
        var fills = dimsBox.querySelectorAll('.dim-fill');
        state.dims.forEach(function (d, i) {
          if (fills[i]) fills[i].style.width = d.score + '%';
        });
      });
    } else if (typeof r.score === 'number') {
      // 星盘模式：只有总分，没有维度条
      block.hidden = false;
      $('score-num').textContent = r.score;
      $('score-caption').textContent = label('scoreCaption', '综合评分');
      $('dims').innerHTML = '';
    } else {
      block.hidden = true;
    }

    showScreen('result');
    var scroll = document.querySelector('.result-scroll');
    if (scroll) scroll.scrollTop = 0;
  }

  /* ---------- Canvas 工具 ---------- */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapText(ctx, text, maxWidth) {
    var lines = [], line = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ctx.measureText(line + ch).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  /* ---------- 分享图（极简白底） ---------- */
  function generateShareImage() {
    var q = state.quiz;
    var r = q.results[state.resultKey];
    var share = q.share || {};
    var hasDims = !!(q.dimensions && q.dimensions.length);
    var hasScore = hasDims || (r && typeof r.score === 'number');

    var W = 750, H = 1334;
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    var darkShare = !!(share.dark);
    var INK = darkShare ? '#ece8f6' : '#1c1c1c';
    var SUB = darkShare ? 'rgba(220, 214, 236, 0.6)' : '#8b8680';
    var LINE = darkShare ? 'rgba(255, 255, 255, 0.13)' : 'rgba(28,28,28,0.09)';
    var PAGE_BG = darkShare ? '#100e18' : '#f7f5f2';
    var CARD_BG = darkShare ? 'rgba(255, 255, 255, 0.06)' : '#ffffff';
    var cx = W / 2;

    // 背景
    ctx.fillStyle = PAGE_BG;
    ctx.fillRect(0, 0, W, H);

    // 顶部标题
    ctx.textAlign = 'center';
    ctx.fillStyle = SUB;
    ctx.font = '400 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(share.slogan || q.title, cx, 62);

    // 主卡：先测量描述行数，无评分时按内容自适应高度，避免空白
    var cardX = 48, cardY = 96, cardW = W - 96;
    var innerW = cardW - 124;
    ctx.font = '400 21px "PingFang SC", sans-serif';
    var maxLines = hasDims ? 2 : 6;
    var allDescLines = wrapText(ctx, r.description, innerW);
    var descLines = allDescLines.slice(0, maxLines);
    // 去掉只剩标点的尾行，避免出现孤零零的「。」独占一行
    while (descLines.length > 1 && /^[。，、！？；：…—\s]+$/.test(descLines[descLines.length - 1])) {
      descLines.pop();
    }
    if (allDescLines.length > maxLines && descLines.length) {
      var lastIdx = descLines.length - 1;
      descLines[lastIdx] = descLines[lastIdx].slice(0, -1) + '…';
    }
    var cardH = hasDims
      ? 880
      : (350 + (descLines.length - 1) * 36 + 60 + (hasScore ? 150 : 0));

    ctx.save();
    ctx.shadowColor = darkShare ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.05)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fillStyle = CARD_BG;
    ctx.fill();
    ctx.restore();

    // 徽章
    ctx.fillStyle = SUB;
    ctx.font = '400 19px "PingFang SC", sans-serif';
    ctx.fillText(label('shareBadge', '我的测试结果'), cx, cardY + 62);

    // emoji
    ctx.font = '76px sans-serif';
    ctx.fillText(r.emoji || '', cx, cardY + 150);

    // 名称
    ctx.fillStyle = INK;
    ctx.font = '600 46px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(r.name, cx, cardY + 216);

    var y = cardY + 216;

    if (hasScore) {
      // 综合分
      ctx.textAlign = 'center';
      ctx.fillStyle = INK;
      ctx.font = '200 104px "PingFang SC", "Helvetica Neue", sans-serif';
      ctx.fillText(String(state.charmScore), cx - 16, y + 130);

      // /100
      ctx.fillStyle = SUB;
      ctx.font = '400 22px "PingFang SC", sans-serif';
      var numW = ctx.measureText(String(state.charmScore)).width;
      // 用固定偏移放右侧
      ctx.fillText('/100', cx + 70, y + 108);

      ctx.fillStyle = SUB;
      ctx.font = '400 17px "PingFang SC", sans-serif';
      ctx.fillText(label('scoreCaption', '综合评分'), cx, y + 170);

      // 维度（星盘模式没有维度条，只留出分数区高度）
      var dimTop = y + 210;
      var barX = cardX + 62, barW = cardW - 124;
      state.dims.forEach(function (d, i) {
        var ly = dimTop + i * 56;
        ctx.textAlign = 'left';
        ctx.fillStyle = SUB;
        ctx.font = '400 20px "PingFang SC", sans-serif';
        ctx.fillText(d.name, barX, ly);

        ctx.textAlign = 'right';
        ctx.fillStyle = INK;
        ctx.font = '500 20px "PingFang SC", sans-serif';
        ctx.fillText(String(d.score), barX + barW, ly);

        ctx.fillStyle = LINE;
        ctx.fillRect(barX, ly + 12, barW, 3);
        ctx.fillStyle = INK;
        ctx.fillRect(barX, ly + 12, Math.round(barW * d.score / 100), 3);
      });

      y = state.dims.length
        ? dimTop + state.dims.length * 56 - 20
        : y + 150;
    }

    // 分隔线
    ctx.fillStyle = LINE;
    ctx.fillRect(cardX + 62, y + 34, cardW - 124, 1);
    y += 34;

    // tagline
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = '400 23px "PingFang SC", sans-serif';
    ctx.fillText(r.tagline ? '「' + r.tagline + '」' : '', cx, y + 52);

    // 描述（行数与省略号已在测量阶段处理）
    ctx.fillStyle = SUB;
    ctx.font = '400 21px "PingFang SC", sans-serif';
    descLines.forEach(function (line, i) {
      ctx.fillText(line, cx, y + 100 + i * 36);
    });

    // 二维码区：有评分时贴底，无评分时紧跟卡片下方
    var qrSize = 176;
    var qrY = hasDims ? (H - 286) : (cardY + cardH + 110);
    var qrX = 62;

    ctx.save();
    roundRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    try {
      var qrUrl = share.url || location.href.split('#')[0];
      var qr = qrcode(0, 'M');
      qr.addData(qrUrl);
      qr.make();
      var qrImg = new Image();
      qrImg.src = qr.createDataURL(6, 2);
      qrImg.onload = function () { finishDraw(qrImg); };
      qrImg.onerror = function () { finishDraw(null); };
    } catch (e) {
      finishDraw(null);
    }

    function finishDraw(qrImg) {
      if (qrImg) ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = '500 26px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(share.shareAsk || '你也来测测', 288, qrY + 56);

      ctx.fillStyle = SUB;
      ctx.font = '400 20px "PingFang SC", sans-serif';
      ctx.fillText(share.cta || '长按识别二维码', 288, qrY + 104);

      ctx.fillStyle = SUB;
      ctx.font = '400 17px "PingFang SC", sans-serif';
      ctx.fillText(share.hashtags || '', 288, qrY + 146);

      ctx.textAlign = 'center';
      ctx.fillStyle = SUB;
      ctx.font = '400 16px "PingFang SC", sans-serif';
      ctx.fillText(q.title, cx, H - 42);

      var url = canvas.toDataURL('image/png');
      $('share-img').src = url;
      $('share-modal').classList.add('open');

      try {
        var a = document.createElement('a');
        a.href = url;
        a.download = label('downloadName', '测试结果') + '-' + r.name + '.png';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch (e) { /* 移动端走长按保存 */ }
    }
  }

  /* ---------- 事件 ---------- */
  function bindEvents() {
    $('btn-start').addEventListener('click', startQuiz);
    $('btn-submit').addEventListener('click', submitForm);
    $('btn-retry').addEventListener('click', function () {
      if (state.quiz.mode === 'birthchart') {
        state.chart = null;
        renderForm();
        showScreen('form');
      } else {
        showScreen('home');
      }
    });
    $('btn-save').addEventListener('click', generateShareImage);
    $('btn-close-modal').addEventListener('click', function () {
      $('share-modal').classList.remove('open');
    });
    $('modal-mask').addEventListener('click', function () {
      $('share-modal').classList.remove('open');
    });
    bindSwipe();
  }

  /* ---------- 启动 ---------- */
  function init(quiz) {
    state.quiz = quiz;
    applyTheme(quiz.theme);
    initHome();
    bindEvents();
    showScreen('home');   // 数据就绪后才显示首页，避免闪到别的测试
  }

  function showError() {
    var boot = $('screen-boot');
    if (boot) {
      boot.innerHTML = '<div class="boot-inner"><p style="font-size:14px;color:#8b8680;letter-spacing:1px">加载失败，请刷新重试</p></div>';
    }
  }

  function boot() {
    // 优先读独立 JSON；file:// 下 fetch 被拦截时回退内嵌数据
    fetch('data/' + QUIZ_ID + '.json')
      .then(function (res) {
        if (!res.ok) throw new Error('quiz not found');
        return res.json();
      })
      .then(init)
      .catch(function () {
        var fallback = window.__QUIZZES__ && window.__QUIZZES__[QUIZ_ID];
        if (fallback) init(fallback);
        else showError();
      });
  }

  boot();
})();
