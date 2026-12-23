// Orquestador determinista. Reemplaza al tech-leader: el orden, los gates y los reintentos
// viven en código; los modelos solo planifican, implementan, testean, corrigen, revisan y documentan.
import { roleSpec } from './roles.mjs';
import { runAgent } from './backends.mjs';
import { snapshot, touched, violations } from './scope.mjs';
import { runCmd, fullTestCfg, securityScan, manifestsTouched, summarizeScan } from './gates.mjs';
import * as S from './state.mjs';
import { matchAny, sh, tail, norm } from './util.mjs';

export class BudgetExceeded extends Error {}

const brief = (o) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => {
      if (Array.isArray(v)) return k + ':\n' + v.map((x) => '  - ' + (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
      if (typeof v === 'string' && v.includes('\n')) return k + ': |\n' + v.replace(/^/gm, '  ');
      return k + ': ' + v;
    })
    .join('\n');

const fmtRanges = (list) => (list || []).map((c) => c.path + (c.start ? ':' + c.start + '-' + (c.end || c.start) : ''));
const uniq = (a) => [...new Set(a.filter(Boolean))];

export class Pipeline {
  constructor(cfg, st, backend, log = console.log) {
    this.cfg = cfg;
    this.st = st;
    this.backend = backend;
    this.log = log;
    this.startCost = st.usage ? st.usage.costUsd : 0;
  }

  save() {
    S.save(this.cfg.root, this.st);
  }

  human(msg) {
    this.st.human = this.st.human || [];
    if (!this.st.human.includes(msg)) this.st.human.push(msg);
  }

  // Corre un agente y controla qué tocó. Devuelve { r, out, touched, bad }.
  // Si pide más potencia (blocked + needs_power) se relanza una vez con el nivel `hard` del rol.
  async call(role, ctx, briefObj, label) {
    const a = await this.callOnce(role, ctx, briefObj, label);
    const why = a.out.status === 'blocked' && a.out.needs_power;
    const hard = this.cfg.roles[role].hard || {};
    if (!why || ctx.hard || !hard.model || a.bad.length) return a;
    this.log('    ↑ ' + role + ' pide más potencia: ' + String(why).slice(0, 120));
    const b = await this.callOnce(role, { ...ctx, hard: true }, briefObj, label);
    b.touched = uniq([...a.touched, ...b.touched]);
    return b;
  }

  async callOnce(role, ctx, briefObj, label) {
    const spent = (this.st.usage ? this.st.usage.costUsd : 0) - this.startCost;
    if (spent >= this.cfg.budgetUsd) throw new BudgetExceeded('presupuesto de la corrida agotado (US$ ' + spent.toFixed(2) + ' de ' + this.cfg.budgetUsd + ')');
    const spec = roleSpec(role, { cfg: this.cfg, ...ctx });
    this.log('  · ' + role + (label ? ' ' + label : '') + ' [' + spec.model + '/' + spec.effort + ']');
    const before = snapshot(this.cfg.root);
    const r = await runAgent(this.backend, spec, brief(briefObj), this.cfg);
    const t = touched(before, snapshot(this.cfg.root));
    const bad = violations(t, spec.write || { files: [] });
    S.addCost(this.st, role, r);
    S.logUsage(this.cfg.root, { plan: this.st.id, role, label, backend: this.backend, model: spec.model, ok: r.ok, error: r.error, costUsd: r.costUsd, turns: r.turns, ms: r.ms, usage: r.usage, touched: t, violations: bad });
    this.save();
    if (!r.ok) this.log('    ✗ ' + role + ': ' + r.error);
    if (bad.length) this.log('    ✗ fuera de alcance: ' + bad.join(', '));
    return { r, out: r.output || {}, touched: t, bad };
  }

  // ------------------------------------------------------------------ plan
  async plan(request) {
    const c = this.cfg.commands;
    const { r, out } = await this.call('planner', {}, {
      request,
      project_commands: Object.keys(c).filter((k) => c[k]).map((k) => k + '_cmd'),
      missing_commands: ['build', 'test'].filter((k) => !c[k]).map((k) => k + '_cmd'),
      rules: 'max 5 production files per task; never list tests or docs in files',
    });
    if (!r.ok || !Array.isArray(out.tasks) || !out.tasks.length) {
      this.st.status = 'blocked';
      this.human('planner falló: ' + (r.error || 'plan vacío'));
      this.save();
      return;
    }
    Object.assign(this.st, {
      title: out.title || this.st.title,
      objective: out.objective || '',
      decisions: out.decisions || [],
      questions: out.questions || [],
      tasks: out.tasks.map((t, i) => ({
        ...t,
        id: t.id || 'T-' + String(i + 1).padStart(3, '0'),
        files: uniq((t.files || []).map(norm)),
        status: 'pending',
        changed: [],
        touched: [],
        tests: [],
        notes: (t.files || []).length > 5 ? ['más de 5 archivos'] : [],
        cycles: 0,
      })),
    });
    const tooBig = this.st.tasks.length > this.cfg.checkpointTasks;
    if (this.st.questions.length) this.st.status = 'awaiting-approval';
    else if ((out.needs_review || tooBig) && !this.autoApprove) this.st.status = 'awaiting-approval';
    else this.st.status = 'running';
    if (!c.test) this.human('falta test_cmd en el CLAUDE.md del proyecto: los tasks se cierran solo con build y escaneos');
    this.save();
  }

  // ------------------------------------------------------------------ gates de un task
  // Devuelve null si está verde, o { kind, text, files, soft, verify }.
  async verify(t, { firstPass }) {
    const c = this.cfg.commands;
    const files = t.touched.filter((f) => !matchAny(f, this.cfg.testGlobs));

    const build = await runCmd(this.cfg, 'build', files);
    if (build.ran && !build.ok) return { kind: 'build', text: build.cmd + ' → exit ' + build.code + '\n' + build.out, files, verify: c.build };

    let qaText = '';
    if (firstPass && t.kind === 'behavior' && c.test) {
      const q = await this.call('qa', {}, {
        task_id: t.id, goal: t.goal, acceptance: t.acceptance, changed: fmtRanges(t.changed), test_cmd: c.test,
      }, t.id);
      t.tests = uniq([...t.tests, ...(q.out.test_files || []).map(norm), ...q.touched.filter((f) => matchAny(f, this.cfg.testGlobs))]);
      if (q.bad.length) return { kind: 'scope', text: 'qa editó fuera de tests: ' + q.bad.join(', '), hard: true };
      if (!q.r.ok) t.notes.push('qa sin resultado: ' + q.r.error);
      else if (q.out.status === 'blocked') t.notes.push('qa blocked: ' + (q.out.reason || ''));
      else t.notes.push('qa: ' + q.out.status + ', ' + (q.out.tests_new || 0) + ' tests nuevos');
      const prod = (q.out.failures || []).filter((f) => f.kind === 'prod-bug');
      if (prod.length) qaText = prod.map((f) => 'FAIL ' + f.name + ' at ' + f.at + '\nexpected: ' + (f.expected || '') + '\nactual: ' + (f.actual || '') + '\nrepro: ' + (f.repro || '') + '\nsuspect: ' + (f.suspect || '')).join('\n\n');
      this.save();
    }

    if (c.test) {
      const testFiles = uniq([...files, ...t.tests]);
      const tr = await runCmd(this.cfg, 'test', testFiles);
      if (tr.ran && !tr.ok) return { kind: 'tests', text: (qaText ? qaText + '\n\n' : '') + tr.cmd + ' → exit ' + tr.code + '\n' + tr.out, files, verify: tr.cmd };
    }

    const which = ['CQ'];
    if (t.sensitive) which.push('SAST', 'SECRET');
    const scan = await securityScan(this.cfg, files, which);
    const findings = scan.flatMap((s) => s.findings);
    for (const s of scan) if (s.status === 'skipped' && s.why !== 'desactivado') t.notes.push(s.tag + ' skipped: ' + s.why.split('\n')[0]);

    if (t.sensitive && firstPass) {
      const rv = await this.call('reviewer', {}, { task_id: t.id, changed: fmtRanges(t.changed), tool_findings: findings.map((f) => f.raw) }, t.id);
      for (const f of rv.out.findings || []) findings.push({ tag: 'REVIEW', path: norm(f.path), line: f.line, raw: 'REVIEW ' + f.path + ':' + f.line + ' ' + f.issue });
    }
    if (!findings.length) return null;
    const hardFindings = findings.filter((f) => f.tag !== 'CQ');
    return {
      kind: hardFindings.length ? 'security' : 'cq',
      soft: !hardFindings.length,
      text: findings.slice(0, 15).map((f) => f.raw).join('\n'),
      files: uniq([...files, ...findings.map((f) => norm(f.path))]),
      verify: uniq(findings.map((f) => ({ SAST: c.sast, SECRET: c.secrets, CQ: c.lint }[f.tag]))).join(' ; ') || c.test,
      findings,
    };
  }

  close(t, status, note) {
    t.status = status;
    if (note) t.notes.push(note);
    if (status === 'blocked' || status === 'escalated') this.human(t.id + ' ' + status + ': ' + note + ' → gdc retry ' + t.id + ' "<info>"');
    this.log('  ' + (status === 'done' ? '✓' : '✗') + ' ' + t.id + ' ' + status + (note ? ' — ' + note : ''));
    this.save();
  }

  async debug(t, failure) {
    const files = uniq(failure.files || t.files).filter((f) => !matchAny(f, this.cfg.testGlobs) && !matchAny(f, this.cfg.docGlobs));
    const d = await this.call('debugger', { files, hard: t.hard || t.cycles > 1 }, {
      task_id: t.id, failure_kind: failure.kind, failure: failure.text, files, verify_cmd: failure.verify, test_cmd: this.cfg.commands.test,
    }, t.id + ' ' + failure.kind);
    if (d.bad.length) return 'debugger editó fuera de alcance: ' + d.bad.join(', ');
    if (!d.r.ok) return 'debugger sin resultado: ' + d.r.error;
    for (const x of d.out.rotate || []) this.human('ROTAR secreto ' + x.kind + ' en ' + x.at + ' (ya salió del código, pero estuvo expuesto)');
    if (d.out.status !== 'fixed') return 'debugger ' + d.out.status + (d.out.test_wrong ? ' (test incorrecto)' : '') + ': ' + (d.out.reason || d.out.cause || '');
    t.changed.push(...(d.out.changed || []));
    t.touched = uniq([...t.touched, ...d.touched]);
    if (d.out.api_change) t.api_change = true;
    t.notes.push('fix ' + failure.kind + ': ' + (d.out.cause || ''));
    return null;
  }

  async runTask(t) {
    const c = this.cfg.commands;
    const resumed = t.status === 'in-progress';
    t.status = 'in-progress';
    this.save();
    this.log('▶ ' + t.id + ' ' + t.goal);

    const dev = await this.call('dev', { files: t.files, hard: t.hard }, {
      task_id: t.id, goal: t.goal, files: t.files, acceptance: t.acceptance, constraints: t.constraints, build_cmd: c.build,
      context: [resumed ? 'possible partial changes from an interrupted run: check git diff -- <files> before editing' : '', ...(t.retryInfo ? ['human: ' + t.retryInfo] : [])].filter(Boolean).join('\n'),
    }, t.id);
    if (dev.bad.length) return this.close(t, 'blocked', 'dev editó fuera de alcance: ' + dev.bad.join(', ') + ' (revisar git diff)');
    if (!dev.r.ok) return this.close(t, 'blocked', 'dev sin resultado: ' + dev.r.error);
    if (dev.out.status === 'blocked') return this.close(t, 'blocked', 'dev: ' + (dev.out.reason || ''));
    // Reintento: el cambio puede venir de la corrida anterior (el archivo ya difiere de HEAD).
    const dirty = snapshot(this.cfg.root);
    const kept = (dev.out.changed || []).map((x) => norm(x.path)).filter((p) => dirty.has(p) && t.files.includes(p));
    const changedFiles = uniq([...dev.touched, ...kept]);
    if (!changedFiles.length) return this.close(t, 'blocked', 'dev no cambió ningún archivo');
    t.changed = dev.out.changed || [];
    t.touched = changedFiles;
    t.api_change = !!dev.out.api_change;
    if (dev.out.api_note) t.api_note = dev.out.api_note;
    if ((dev.out.unmet || []).length) t.notes.push('unmet: ' + dev.out.unmet.join('; '));

    const fmt = await runCmd(this.cfg, 'fmt', t.touched.filter((f) => !matchAny(f, this.cfg.testGlobs)));
    if (fmt.ran && !fmt.ok) t.notes.push('fmt falló (exit ' + fmt.code + ')');

    let firstPass = true;
    for (;;) {
      const failure = await this.verify(t, { firstPass });
      firstPass = false;
      if (!failure) return this.close(t, 'done');
      if (failure.hard) return this.close(t, 'blocked', failure.text);
      this.log('    ✗ gate ' + failure.kind + ': ' + failure.text.split('\n')[0].slice(0, 120));
      if (t.cycles >= this.cfg.maxCycles) {
        if (failure.soft) {
          this.human(t.id + ' CQ pendiente: ' + failure.findings.map((f) => f.path + ':' + f.line).join(', '));
          return this.close(t, 'done', 'CQ sin resolver tras ' + t.cycles + ' ciclos');
        }
        return this.close(t, 'escalated', failure.kind + ' sigue fallando tras ' + t.cycles + ' ciclos: ' + failure.text.split('\n')[0].slice(0, 160));
      }
      t.cycles++;
      const err = await this.debug(t, failure);
      if (err) return this.close(t, 'escalated', err);
    }
  }

  // ------------------------------------------------------------------ cierre del plan
  async finish() {
    const done = this.st.tasks.filter((t) => t.status === 'done');
    const all = uniq(done.flatMap((t) => t.touched));
    const prod = all.filter((f) => !matchAny(f, this.cfg.testGlobs));
    this.st.final = this.st.final || {};
    this.log('▶ cierre: escaneo de seguridad sobre ' + all.length + ' archivos');

    const which = ['SAST', 'SECRET', 'CQ'];
    if (manifestsTouched(this.cfg, all)) which.push('SCA');
    const fake = { id: 'FINAL', files: prod, touched: prod, changed: [], tests: [], notes: [], cycles: 0, hard: false };
    let scan = await securityScan(this.cfg, all, which);
    for (let cycle = 0; ; cycle++) {
      const fixable = scan.flatMap((s) => s.findings).filter((f) => f.tag === 'SAST' || f.tag === 'SECRET');
      if (!fixable.length || cycle >= this.cfg.maxCycles) {
        for (const f of fixable) this.human('sin resolver: ' + f.raw);
        break;
      }
      const err = await this.debug(fake, { kind: 'security', text: fixable.slice(0, 15).map((f) => f.raw).join('\n'), files: uniq([...prod, ...fixable.map((f) => norm(f.path))]), verify: null });
      if (err) {
        this.human('cierre: ' + err);
        break;
      }
      scan = await securityScan(this.cfg, all, which.filter((w) => w !== 'SCA'));
    }
    for (const s of scan) {
      if (s.tag === 'SCA') for (const f of s.findings) this.human('SCA (decide el humano): ' + f.raw);
      if (s.tag === 'CQ') for (const f of s.findings) this.human('CQ: ' + f.raw);
      if (s.status === 'skipped' && s.why !== 'desactivado') this.human(s.tag + ' no corrió: ' + s.why.split('\n')[0]);
    }
    this.st.final.scan = summarizeScan(scan);

    const full = fullTestCfg(this.cfg);
    if (full) {
      const r = await sh(full, { cwd: this.cfg.root, timeoutSec: this.cfg.commandTimeoutSec });
      this.st.final.fullSuite = r.code === 0 ? 'pass' : 'fail';
      if (r.code !== 0) {
        const err = await this.debug(fake, { kind: 'tests', text: full + ' → exit ' + r.code + '\n' + tail(r.out, 40), files: prod, verify: full });
        const r2 = err ? r : await sh(full, { cwd: this.cfg.root, timeoutSec: this.cfg.commandTimeoutSec });
        this.st.final.fullSuite = r2.code === 0 ? 'pass (tras fix)' : 'fail';
        if (r2.code !== 0) this.human('suite completa en rojo: ' + full + (err ? ' — ' + err : ''));
      }
    } else this.st.final.fullSuite = 'sin test_cmd';
    this.save();

    const api = done.filter((t) => t.api_change);
    if (api.length) {
      const d = await this.call('documenter', { files: prod }, {
        changed: done.flatMap((t) => fmtRanges(t.changed)),
        api_changes: api.map((t) => t.id + ': ' + (t.api_note || t.goal)),
      }, 'final');
      this.st.final.docs = d.bad.length ? 'fuera de alcance: ' + d.bad.join(', ') : d.r.ok ? d.out.status + ' ' + (d.out.files || []).join(', ') : 'error: ' + d.r.error;
      if (d.bad.length) this.human('documenter editó fuera de alcance: ' + d.bad.join(', '));
    } else this.st.final.docs = 'SKIP (sin cambios de API)';

    const open = this.st.tasks.filter((t) => t.status === 'blocked' || t.status === 'escalated');
    this.st.status = open.length ? 'blocked' : 'complete';
    this.save();
    if (this.st.status === 'complete') S.archive(this.cfg.root, this.st); // state.json queda hasta el próximo plan, para `gdc status`
  }

  async run() {
    if (this.st.status !== 'running') return;
    for (const t of this.st.tasks) {
      if (t.status !== 'pending' && t.status !== 'in-progress') continue;
      await this.runTask(t);
      // Los tasks siguientes suelen depender del anterior: frenar y dejarlo al humano.
      if (t.status !== 'done') {
        this.st.status = 'blocked';
        this.save();
        return;
      }
    }
    if (!(this.st.final && this.st.final.scan)) await this.finish();
  }
}
