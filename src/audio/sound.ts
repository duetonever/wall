/// <reference types="vite/client" />
import place from './placement-a.wav?inline'
import tap from './placement-c.wav?inline'
import rubble from './removal-a.wav?inline'
import bell from './rotate.wav?inline'

// Each note reuses a decoded CC0 recording layered with zero-footprint Web Audio
// synthesis for elemental/tactile distinction (ice, magnet, shield, breach, phase).
type Cue = 'pick' | 'throw' | 'break' | 'hit' | 'blast' | 'win' | 'lose' | 'ready' | 'bounce' | 'heavy' | 'echo' | 'recover' | 'warning' | 'freeze' | 'pull' | 'block' | 'breach' | 'phase' | 'pry' | 'crack' | 'collapse' | 'intrude'
/** Map lane index (0=left, 1=center, 2=right) to subtle stereo pan [-0.65..0.65]. */
export function lanePan(lane: number): number {
  return lane === 0 ? -.65 : lane === 2 ? .65 : 0
}
type Note = [url:string, volume:number, speed:number, delay?:number]
const cues: Record<Cue, Note[]> = {
  ready: [[bell,.13,1.8]],
  bounce: [[tap,.18,1.4],[bell,.08,2.2,.045]],
  heavy: [[place,.32,.52],[rubble,.14,.72,.05]],
  echo: [[tap,.14,1.68,.084]],
  recover: [[place,.14,1.4],[bell,.12,1.55,.06]],
  warning: [[bell,.2,.63],[bell,.15,.63,.13]],
  pick: [[tap, .20, 1.25]],
  pry: [[tap, .26, 1.45], [place, .16, 1.1, .02]],
  crack: [[rubble, .34, .62], [tap, .16, .75, .06]],
  collapse: [[place, .54, .42], [rubble, .48, .68, .03], [rubble, .34, .95, .09]],
  intrude: [[bell, .28, 1.55], [bell, .26, 1.85, .09], [bell, .24, 1.55, .18]],
  throw: [[place, .25, 1.5], [tap, .12, .8, .035]],
  break: [[rubble, .44, .92]],
  hit: [[place, .47, .72], [tap, .19, 1.04, .017]],
  // Sharp crack, low thump, then a short shower of stones.
  blast: [[tap, .21, 1.48], [place, .49, .55, .012], [rubble, .36, 1.32, .047]],
  freeze: [[bell, .14, 2.35], [tap, .12, 2.1, .03]],
  pull: [[rubble, .16, 1.55]],
  block: [[bell, .18, 1.35], [tap, .16, 1.85, .01]],
  breach: [[rubble, .52, .56], [bell, .24, .46, .02]],
  phase: [[bell, .22, .62], [rubble, .38, .75, .04], [bell, .2, .92, .12]],
  win: [[bell, .14, 1], [bell, .16, 1.26, .09], [bell, .18, 1.5, .18], [bell, .18, 2, .29]],
  lose: [[bell, .15, 1], [bell, .15, .75, .11], [rubble, .25, .63, .2]],
}

export class Sound {
  private ctx?: AudioContext
  private master?: GainNode
  private blastBus?: DynamicsCompressorNode
  private lastBlast = -Infinity
  private lastHit = -Infinity
  private hitStreak = 0
  private muted = false
  private buffers = new Map<string, Promise<AudioBuffer | null>>()

  get enabled(){ return !this.muted }
  set enabled(on:boolean) {
    this.muted = !on
    if (this.master) this.master.gain.value = on ? 1 : 0
  }

  // Decode before the first gesture. Resume output only inside an input event.
  prepare():void {
    if (this.muted || typeof AudioContext === 'undefined') return
    try {
      if (!this.ctx) {
        const ctx = this.ctx = new AudioContext()
        this.master = ctx.createGain()
        this.master.connect(ctx.destination)
        const limiter = this.blastBus = ctx.createDynamicsCompressor()
        limiter.threshold.value = -10
        limiter.knee.value = 3
        limiter.ratio.value = 16
        limiter.attack.value = .001
        limiter.release.value = .09
        limiter.connect(this.master)
        for (const url of [place, tap, rubble, bell]) {
          const buffer = fetch(url).then(r=>r.arrayBuffer())
            .then(bytes=>ctx.decodeAudioData(bytes)).catch(()=>null)
          this.buffers.set(url,buffer)
        }
      }
    } catch {
      // Some embedded browsers block Web Audio.
    }
  }

  unlock():void {
    this.prepare()
    if(!this.muted&&this.ctx?.state==='suspended')void this.ctx.resume().catch(()=>{})
  }

  private synth(name:Cue, ctx:AudioContext, output:AudioNode){
    const t = ctx.currentTime
    if (name==='blast' || name==='breach' || name==='phase' || name==='collapse') {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      osc.type = name==='breach' ? 'sawtooth' : 'sine'
      osc.frequency.setValueAtTime(name==='phase'?155:name==='collapse'?92:115, t)
      osc.frequency.exponentialRampToValueAtTime(name==='breach'?34:name==='collapse'?28:42, t+(name==='breach'||name==='collapse'?.28:.19))
      gain.gain.setValueAtTime(name==='breach'?.22:name==='collapse'?.32:.28, t)
      gain.gain.exponentialRampToValueAtTime(.001, t+(name==='breach'||name==='collapse'?.31:.21))
      osc.connect(gain).connect(output)
      osc.start(t); osc.stop(t+.34)
    } else if (name==='crack') {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(98, t)
      osc.frequency.exponentialRampToValueAtTime(48, t+.22)
      gain.gain.setValueAtTime(.11, t)
      gain.gain.exponentialRampToValueAtTime(.001, t+.24)
      osc.connect(gain).connect(output)
      osc.start(t); osc.stop(t+.26)
    } else if (name==='freeze') {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(1480, t)
      osc.frequency.exponentialRampToValueAtTime(2220, t+.11)
      gain.gain.setValueAtTime(.11, t)
      gain.gain.exponentialRampToValueAtTime(.001, t+.14)
      osc.connect(gain).connect(output)
      osc.start(t); osc.stop(t+.15)
    } else if (name==='pull') {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(340, t)
      osc.frequency.exponentialRampToValueAtTime(140, t+.14)
      gain.gain.setValueAtTime(.12, t)
      gain.gain.exponentialRampToValueAtTime(.001, t+.15)
      osc.connect(gain).connect(output)
      osc.start(t); osc.stop(t+.16)
    } else if (name==='block') {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      osc.type = 'square'
      osc.frequency.setValueAtTime(640, t)
      osc.frequency.exponentialRampToValueAtTime(420, t+.08)
      gain.gain.setValueAtTime(.08, t)
      gain.gain.exponentialRampToValueAtTime(.001, t+.09)
      osc.connect(gain).connect(output)
      osc.start(t); osc.stop(t+.1)
    }
  }

  play(name:Cue, pan=0):void {
    const ctx=this.ctx, base=(name==='blast'||name==='breach'||name==='phase'||name==='collapse') ? this.blastBus : this.master
    if (this.muted || !ctx || !base) return
    if (name==='blast') {
      // Simultaneous chain reactions share one attack, even during fast-forward.
      if (ctx.currentTime-this.lastBlast < .09) return
      this.lastBlast=ctx.currentTime
    }
    let output: AudioNode = base
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.value = Math.max(-.85, Math.min(.85, pan))
      panner.connect(base)
      output = panner
    }
    let pitchScale = 1
    if (name==='hit') {
      this.hitStreak = ctx.currentTime - this.lastHit < .65 ? Math.min(7, this.hitStreak + 1) : 0
      this.lastHit = ctx.currentTime
      pitchScale = 1 + this.hitStreak * .045
    }
    this.synth(name, ctx, output)
    for (const [url,volume,rate,delay=0] of cues[name]) {
      void this.buffers.get(url)?.then(buffer=>{
        if (!buffer || this.muted || ctx.state==='closed') return
        const source=ctx.createBufferSource()
        source.buffer=buffer
        source.playbackRate.value=rate*pitchScale
        const gain=ctx.createGain()
        gain.gain.value=volume
        source.connect(gain).connect(output)
        source.start(ctx.currentTime+delay)
      })
    }
  }
}
