/// <reference types="vite/client" />
import place from './placement-a.wav?inline'
import tap from './placement-c.wav?inline'
import rubble from './removal-a.wav?inline'
import bell from './rotate.wav?inline'

// Each note reuses a decoded CC0 recording. Playback never gates gameplay.
type Cue = 'pick' | 'throw' | 'break' | 'hit' | 'blast' | 'win' | 'lose' | 'ready' | 'bounce' | 'heavy' | 'echo' | 'recover' | 'warning'
type Note = [url:string, volume:number, speed:number, delay?:number]
const cues: Record<Cue, Note[]> = {
  ready: [[bell,.13,1.8]],
  bounce: [[tap,.18,1.4],[bell,.08,2.2,.045]],
  heavy: [[place,.32,.52],[rubble,.14,.72,.05]],
  echo: [[tap,.14,1.68,.084]],
  recover: [[place,.14,1.4],[bell,.12,1.55,.06]],
  warning: [[bell,.2,.63],[bell,.15,.63,.13]],
  pick: [[tap, .20, 1.25]],
  throw: [[place, .25, 1.5], [tap, .12, .8, .035]],
  break: [[rubble, .44, .92]],
  hit: [[place, .47, .72], [tap, .19, 1.04, .017]],
  // Sharp crack, low thump, then a short shower of stones.
  blast: [[tap, .21, 1.48], [place, .49, .55, .012], [rubble, .36, 1.32, .047]],
  win: [[bell, .14, 1], [bell, .16, 1.26, .09], [bell, .18, 1.5, .18], [bell, .18, 2, .29]],
  lose: [[bell, .15, 1], [bell, .15, .75, .11], [rubble, .25, .63, .2]],
}

export class Sound {
  private ctx?: AudioContext
  private master?: GainNode
  private blastBus?: DynamicsCompressorNode
  private lastBlast = -Infinity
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

  play(name:Cue):void {
    const ctx=this.ctx, output=name==='blast' ? this.blastBus : this.master
    if (this.muted || !ctx || !output) return
    if (name==='blast') {
      // Simultaneous chain reactions share one attack, even during fast-forward.
      if (ctx.currentTime-this.lastBlast < .09) return
      this.lastBlast=ctx.currentTime
    }
    for (const [url,volume,rate,delay=0] of cues[name]) {
      void this.buffers.get(url)?.then(buffer=>{
        if (!buffer || this.muted || ctx.state==='closed') return
        const source=ctx.createBufferSource()
        source.buffer=buffer
        source.playbackRate.value=rate
        const gain=ctx.createGain()
        gain.gain.value=volume
        source.connect(gain).connect(output)
        source.start(ctx.currentTime+delay)
      })
    }
  }
}
