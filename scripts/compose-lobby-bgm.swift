#!/usr/bin/env swift
import AVFoundation
import AudioToolbox
import Foundation

// Deterministic PRNG for subtle human touch while keeping builds bit-reproducible.
struct SeededRNG {
  private var state: UInt64
  init(seed: UInt64) { self.state = seed == 0 ? 0x9E3779B97F4A7C15 : seed }
  mutating func nextDouble() -> Double {
    state ^= state >> 12
    state ^= state << 25
    state ^= state >> 27
    let value = state &* 0x2545F4914F6CDD1D
    return Double(value >> 11) / Double(1 << 53)
  }
  mutating func range(_ lo: Double, _ hi: Double) -> Double {
    lo + (hi - lo) * nextDouble()
  }
}

enum MidiEventKind {
  case noteOn(channel: UInt8, note: UInt8, velocity: UInt8)
  case noteOff(channel: UInt8, note: UInt8)
  case control(channel: UInt8, cc: UInt8, value: UInt8)
  case program(channel: UInt8, program: UInt8)
  case pitchBend(channel: UInt8, value: UInt16) // 0..16383, center 8192 (±2 semitones)
}

struct ScheduledMidiEvent {
  let timeSec: Double
  let order: Int
  let kind: MidiEventKind
}

/// Strictly holds the original tempo, with only a subtle natural ritardando on the final 2 bars.
struct TempoMap {
  let points: [(beat: Double, bpm: Double)]

  func bpm(at beat: Double) -> Double {
    guard let first = points.first else { return 80.0 }
    if beat <= first.beat { return first.bpm }
    for i in 0..<(points.count - 1) {
      let a = points[i]
      let b = points[i + 1]
      if beat <= b.beat {
        let span = max(0.0001, b.beat - a.beat)
        let u = (beat - a.beat) / span
        return a.bpm + (b.bpm - a.bpm) * u
      }
    }
    return points.last!.bpm
  }

  func sec(at targetBeat: Double) -> Double {
    if targetBeat <= 0 { return 0.0 }
    let step = 0.05
    var b = 0.0
    var acc = 0.0
    while b < targetBeat {
      let nextB = min(targetBeat, b + step)
      let midBpm = bpm(at: 0.5 * (b + nextB))
      acc += (nextB - b) * (60.0 / midBpm)
      b = nextB
    }
    return acc
  }
}

final class ScoreBuilder {
  var events: [ScheduledMidiEvent] = []
  private var nextOrder = 0
  private var rng: SeededRNG

  init(seed: UInt64) {
    self.rng = SeededRNG(seed: seed)
  }

  func emit(_ timeSec: Double, _ kind: MidiEventKind) {
    events.append(ScheduledMidiEvent(timeSec: max(0.0, timeSec), order: nextOrder, kind: kind))
    nextOrder += 1
  }

  func setupChannel(_ ch: UInt8, program: UInt8, volume: UInt8, pan: UInt8 = 64, expression: UInt8 = 104) {
    emit(0.0, .program(channel: ch, program: program))
    emit(0.001, .control(channel: ch, cc: 7, value: volume))
    emit(0.002, .control(channel: ch, cc: 10, value: pan))
    emit(0.003, .control(channel: ch, cc: 11, value: expression))
    emit(0.004, .control(channel: ch, cc: 1, value: 0))
    emit(0.005, .pitchBend(channel: ch, value: 8192))
  }

  func note(
    channel: UInt8,
    pitch: Int,
    startSec: Double,
    durationSec: Double,
    velocity: Int,
    humanizeMs: Double = 6.0
  ) {
    let jitter = humanizeMs > 0 ? rng.range(-humanizeMs, humanizeMs) / 1000.0 : 0.0
    let velJitter = Int(rng.range(-3.0, 3.0))
    let p = UInt8(clamping: pitch)
    let v = UInt8(clamping: max(12, min(118, velocity + velJitter)))
    let t0 = max(0.012, startSec + jitter)
    let t1 = max(t0 + 0.04, t0 + durationSec)
    emit(t0, .noteOn(channel: channel, note: p, velocity: v))
    emit(t1, .noteOff(channel: channel, note: p))
  }

  func rolledChord(
    channel: UInt8,
    pitches: [Int],
    startSec: Double,
    durationSec: Double,
    velocity: Int,
    spreadSec: Double = 0.045
  ) {
    let sorted = pitches.sorted()
    for (idx, p) in sorted.enumerated() {
      let v = velocity + (idx == sorted.count - 1 ? 4 : -3)
      note(
        channel: channel,
        pitch: p,
        startSec: startSec + Double(idx) * spreadSec,
        durationSec: max(0.16, durationSec - Double(idx) * spreadSec * 0.4),
        velocity: v,
        humanizeMs: 4.0
      )
    }
  }

  /// Clean sustain pedal per harmonic change.
  func pedal(channel: UInt8, startSec: Double, endSec: Double) {
    emit(max(0.006, startSec), .control(channel: channel, cc: 64, value: 0))
    emit(max(0.022, startSec + 0.022), .control(channel: channel, cc: 64, value: 118))
    emit(max(startSec + 0.06, endSec - 0.032), .control(channel: channel, cc: 64, value: 0))
  }

  /// Clean Guzheng plucked note (Ch 1 Koto + subtle Ch 2 Harp resonance).
  func guzhengNote(
    pitch: Int,
    startSec: Double,
    durationSec: Double,
    velocity: Int,
    vibrato: Bool = false
  ) {
    note(channel: 1, pitch: pitch, startSec: startSec, durationSec: durationSec * 1.15, velocity: velocity, humanizeMs: 5.0)
    note(channel: 2, pitch: pitch, startSec: startSec + 0.004, durationSec: durationSec * 1.25, velocity: max(18, velocity - 24), humanizeMs: 4.0)
    if vibrato && durationSec > 0.55 {
      let steps = Int(min(14.0, (durationSec - 0.16) * 14.0))
      for i in 0..<steps {
        let t = startSec + 0.15 + Double(i) * 0.055
        let env = sin(Double.pi * Double(i) / Double(max(1, steps)))
        let delta = Int(sin(Double(i) * 1.3) * 130.0 * env)
        emit(t, .pitchBend(channel: 1, value: UInt16(clamping: 8192 + delta)))
      }
      emit(startSec + durationSec - 0.02, .pitchBend(channel: 1, value: 8192))
    }
  }

  /// Pure lyrical bamboo flute (Dizi on Ch 3 or Xiao on Ch 4) with natural breath arc.
  func fluteNote(
    channel: UInt8,
    pitch: Int,
    startSec: Double,
    durationSec: Double,
    velocity: Int,
    scoopSemitones: Double = 0.0
  ) {
    let t0 = max(0.014, startSec)
    let dur = max(0.10, durationSec)

    if abs(scoopSemitones) > 0.05 && dur >= 0.35 {
      let bendStart = 8192 + Int(max(-1.0, min(1.0, scoopSemitones)) * 4096.0)
      emit(max(0.008, t0 - 0.010), .pitchBend(channel: channel, value: UInt16(clamping: bendStart)))
      let slideDur = min(0.09, dur * 0.24)
      for i in 1...6 {
        let u = Double(i) / 6.0
        let val = bendStart + Int(Double(8192 - bendStart) * u)
        emit(t0 + u * slideDur, .pitchBend(channel: channel, value: UInt16(clamping: val)))
      }
    } else {
      emit(max(0.008, t0 - 0.008), .pitchBend(channel: channel, value: 8192))
    }

    expressionArc(channel: channel, startSec: t0, durationSec: dur, low: max(46, velocity - 22), peak: min(114, velocity + 10), peakPos: 0.40)
    note(channel: channel, pitch: pitch, startSec: t0, durationSec: dur * 0.99, velocity: velocity, humanizeMs: 5.0)
  }

  func expressionArc(channel: UInt8, startSec: Double, durationSec: Double, low: Int, peak: Int, peakPos: Double = 0.45) {
    let steps = max(6, Int(durationSec * 12.0))
    for i in 0...steps {
      let u = Double(i) / Double(steps)
      let tri = u < peakPos ? (u / peakPos) : ((1.0 - u) / max(0.06, 1.0 - peakPos))
      let smooth = 0.5 - 0.5 * cos(Double.pi * max(0.0, min(1.0, tri)))
      let val = UInt8(clamping: low + Int(Double(peak - low) * smooth))
      emit(startSec + u * durationSec, .control(channel: channel, cc: 11, value: val))
    }
  }
}

func renderScoreToWav(
  builder: ScoreBuilder,
  totalDurationSec: Double,
  reverbWet: Float,
  highShelfCutDb: Float,
  outputWavPath: String
) throws {
  let sampleRate: Double = 44100.0
  let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 2)!
  let engine = AVAudioEngine()

  let synthDesc = AudioComponentDescription(
    componentType: kAudioUnitType_MusicDevice,
    componentSubType: kAudioUnitSubType_MIDISynth,
    componentManufacturer: kAudioUnitManufacturer_Apple,
    componentFlags: 0,
    componentFlagsMask: 0
  )
  let synth = AVAudioUnitMIDIInstrument(audioComponentDescription: synthDesc)

  let eq = AVAudioUnitEQ(numberOfBands: 3)
  // Warm acoustic piano soundboard body
  eq.bands[0].filterType = .parametric
  eq.bands[0].frequency = 230
  eq.bands[0].bandwidth = 1.3
  eq.bands[0].gain = 1.8
  eq.bands[0].bypass = false
  // Natural singing presence
  eq.bands[1].filterType = .parametric
  eq.bands[1].frequency = 1800
  eq.bands[1].bandwidth = 1.4
  eq.bands[1].gain = 0.4
  eq.bands[1].bypass = false
  // Gentle acoustic warmth rolloff
  eq.bands[2].filterType = .highShelf
  eq.bands[2].frequency = 4800
  eq.bands[2].gain = highShelfCutDb
  eq.bands[2].bypass = false

  let reverb = AVAudioUnitReverb()
  reverb.loadFactoryPreset(.mediumHall2)
  reverb.wetDryMix = reverbWet

  engine.attach(synth)
  engine.attach(eq)
  engine.attach(reverb)

  engine.connect(synth, to: eq, format: format)
  engine.connect(eq, to: reverb, format: format)
  engine.connect(reverb, to: engine.mainMixerNode, format: format)

  let maxFrames: AVAudioFrameCount = 256
  try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: maxFrames)
  try engine.start()

  var cfBankURL: CFURL = NSURL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls") as CFURL
  _ = withUnsafePointer(to: &cfBankURL) { ptr in
    AudioUnitSetProperty(
      synth.audioUnit,
      AudioUnitPropertyID(kMusicDeviceProperty_SoundBankURL),
      AudioUnitScope(kAudioUnitScope_Global),
      0,
      ptr,
      UInt32(MemoryLayout<CFURL>.size)
    )
  }

  let sorted = builder.events.sorted {
    if $0.timeSec != $1.timeSec { return $0.timeSec < $1.timeSec }
    return $0.order < $1.order
  }

  let outUrl = URL(fileURLWithPath: outputWavPath)
  let outSettings: [String: Any] = [
    AVFormatIDKey: kAudioFormatLinearPCM,
    AVSampleRateKey: sampleRate,
    AVNumberOfChannelsKey: 2,
    AVLinearPCMBitDepthKey: 16,
    AVLinearPCMIsFloatKey: false,
    AVLinearPCMIsBigEndianKey: false,
    AVLinearPCMIsNonInterleaved: false,
  ]
  let outFile = try AVAudioFile(forWriting: outUrl, settings: outSettings)
  let pcmBuffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: maxFrames)!

  let totalFrames = AVAudioFramePosition(totalDurationSec * sampleRate)
  var eventIdx = 0

  while engine.manualRenderingSampleTime < totalFrames {
    let blockStartSample = engine.manualRenderingSampleTime
    let remaining = totalFrames - blockStartSample
    let framesToRender = AVAudioFrameCount(min(AVAudioFramePosition(maxFrames), remaining))
    let blockEndSec = Double(blockStartSample + AVAudioFramePosition(framesToRender)) / sampleRate

    while eventIdx < sorted.count && sorted[eventIdx].timeSec <= blockEndSec {
      let ev = sorted[eventIdx]
      switch ev.kind {
      case let .noteOn(ch, note, vel):
        synth.startNote(note, withVelocity: vel, onChannel: ch)
      case let .noteOff(ch, note):
        synth.stopNote(note, onChannel: ch)
      case let .control(ch, cc, val):
        synth.sendController(cc, withValue: val, onChannel: ch)
      case let .program(ch, prog):
        synth.sendProgramChange(prog, onChannel: ch)
      case let .pitchBend(ch, val):
        synth.sendPitchBend(val, onChannel: ch)
      }
      eventIdx += 1
    }

    let status = try engine.renderOffline(framesToRender, to: pcmBuffer)
    if status == .success {
      try outFile.write(from: pcmBuffer)
    } else if status == .error {
      throw NSError(domain: "ComposeLobbyBgm", code: 2, userInfo: [NSLocalizedDescriptionKey: "Offline render failed"])
    }
  }

  engine.stop()
}

struct PianoChord {
  let bass: Int
  let tones: [Int]
}

struct MelodyEvent {
  let beat: Double
  let dur: Double
  let pitch: Int
  let vel: Int
  let scoop: Double
  let vib: Bool

  init(_ beat: Double, _ dur: Double, _ pitch: Int, _ vel: Int = 82, scoop: Double = 0.0, vib: Bool = false) {
    self.beat = beat
    self.dur = dur
    self.pitch = pitch
    self.vel = vel
    self.scoop = scoop
    self.vib = vib
  }
}

// ============================================================================
// TRACK 1: Blue and White Porcelain (《青花瓷》 · Pure Piano with Guzheng & Dizi)
// Exact original Key (1 = A Major, A4 = 69), steady original tempo (118 BPM),
// and exact original bar-by-bar melody & rhythm:
//   Intro (Guzheng + Piano) -> Verse 1A & 1B (Pure Piano) -> Chorus 1 (Piano + Guzheng)
//   -> Original Interlude (Guzheng + Dizi) -> Verse 2B (Pure Piano)
//   -> Chorus 2 (Pure Piano + Dizi) -> Outro (Pure Piano + Guzheng)
// ============================================================================
func buildBlueAndWhitePorcelain() -> (ScoreBuilder, Double) {
  let s = ScoreBuilder(seed: 200711)
  s.setupChannel(0, program: 0, volume: 102, pan: 64, expression: 106)  // Acoustic Grand Piano (primary voice)
  s.setupChannel(1, program: 107, volume: 88, pan: 72, expression: 102) // Guzheng (Koto)
  s.setupChannel(2, program: 46, volume: 54, pan: 70, expression: 92)   // Subtle Harp body for Guzheng
  s.setupChannel(3, program: 73, volume: 78, pan: 56, expression: 94)   // Lyrical Dizi Flute

  // Scale degrees in A Major (1 = A4 = 69)
  let d5L = 64 // E4  (5.)
  let d6L = 66 // F#4 (6.)
  let d1  = 69 // A4  (1)
  let d2  = 71 // B4  (2)
  let d3  = 73 // C#5 (3)
  let d5  = 76 // E5  (5)
  let d6  = 78 // F#5 (6)

  // Strictly steady original 118 BPM across the entire song; gentle ritardando only on final 2 bars.
  // Total: 84 bars = 336 beats (~173s, ~2m53s)
  let tm = TempoMap(points: [
    (0, 118),
    (326, 118),
    (334, 100),
    (340, 88),
  ])

  let cA    = PianoChord(bass: 45, tones: [52, 57, 61, 64])
  let cA9   = PianoChord(bass: 45, tones: [52, 57, 59, 64])
  let cFsm  = PianoChord(bass: 42, tones: [49, 54, 57, 61])
  let cBm7  = PianoChord(bass: 47, tones: [54, 57, 59, 62])
  let cE7   = PianoChord(bass: 40, tones: [47, 52, 56, 59])
  let cE4   = PianoChord(bass: 40, tones: [47, 52, 57, 59])
  let cD    = PianoChord(bass: 38, tones: [45, 50, 54, 57])
  let cCsm  = PianoChord(bass: 49, tones: [56, 59, 61, 64])
  let cEg   = PianoChord(bass: 44, tones: [52, 56, 59, 64])

  enum AccompDensity { case light, steady, warm, ending }

  func layPianoLeftHand(startBar: Int, chords: [PianoChord], density: AccompDensity) {
    for (idx, ch) in chords.enumerated() {
      let bar = startBar + idx
      let b0 = Double(bar * 4)
      let t0 = tm.sec(at: b0)
      let tEnd = tm.sec(at: b0 + 4.0)
      let barDur = tEnd - t0

      s.pedal(channel: 0, startSec: t0, endSec: tEnd)

      if density == .ending && idx >= chords.count - 2 {
        s.note(channel: 0, pitch: ch.bass, startSec: t0, durationSec: barDur * 1.4, velocity: 54, humanizeMs: 7)
        s.rolledChord(channel: 0, pitches: ch.tones, startSec: t0 + 0.05, durationSec: barDur * 1.4, velocity: 50, spreadSec: 0.055)
        continue
      }

      let bassVel = (density == .warm) ? 62 : (density == .steady ? 56 : 50)
      s.note(channel: 0, pitch: ch.bass, startSec: t0, durationSec: barDur * 0.92, velocity: bassVel, humanizeMs: 6)

      let pattern: [(Double, Int, Int)] = (density == .light)
        ? [(1.0, 0, -10), (2.0, 1, -6), (3.0, 2, -10)]
        : [(0.5, 0, -14), (1.0, 1, -8), (2.0, 2, -6), (2.5, 1, -14), (3.0, 3, -10)]

      for (off, tIdx, vDelta) in pattern {
        let ts = tm.sec(at: b0 + off)
        s.note(channel: 0, pitch: ch.tones[tIdx % ch.tones.count], startSec: ts, durationSec: 0.85, velocity: max(32, bassVel + vDelta), humanizeMs: 6)
      }
    }
  }

  // Exact original 8-bar Intro (`5 5 3 2 3 2 1 6. | 2 3 2 1 6. | 2 3 2 1 6. 1 2 6. 3 | 1 2 3 5 5 3 2 1 | 2 1 6. | 1 2 3 6 5`)
  let originalIntro8Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d5, 80), MelodyEvent(0.5, 0.5, d5, 78), MelodyEvent(1.0, 0.5, d3, 78),
    MelodyEvent(1.5, 0.5, d2, 74), MelodyEvent(2.0, 0.5, d3, 76), MelodyEvent(2.5, 0.5, d2, 74),
    MelodyEvent(3.0, 0.5, d1, 72), MelodyEvent(3.5, 1.5, d6L, 74, vib: true),

    MelodyEvent(5.5, 0.5, d2, 74), MelodyEvent(6.0, 0.5, d3, 78), MelodyEvent(6.5, 0.5, d2, 74),
    MelodyEvent(7.0, 0.5, d1, 72), MelodyEvent(7.5, 2.0, d6L, 74, vib: true),

    MelodyEvent(10.0, 0.5, d2, 74), MelodyEvent(10.5, 0.5, d3, 78), MelodyEvent(11.0, 0.5, d2, 74),
    MelodyEvent(11.5, 0.5, d1, 72), MelodyEvent(12.0, 1.0, d6L, 72),
    MelodyEvent(13.0, 0.5, d1, 74), MelodyEvent(13.5, 0.5, d2, 76), MelodyEvent(14.0, 0.5, d6L, 72),
    MelodyEvent(14.5, 1.5, d3, 80, vib: true),

    MelodyEvent(16.0, 0.5, d1, 74), MelodyEvent(16.5, 0.5, d2, 76), MelodyEvent(17.0, 0.5, d3, 78),
    MelodyEvent(17.5, 0.5, d5, 82), MelodyEvent(18.0, 0.5, d5, 80), MelodyEvent(18.5, 0.5, d3, 76),
    MelodyEvent(19.0, 0.5, d2, 74), MelodyEvent(19.5, 1.5, d1, 76, vib: true),

    MelodyEvent(21.5, 0.5, d2, 76), MelodyEvent(22.0, 0.5, d1, 74), MelodyEvent(22.5, 2.5, d6L, 74, vib: true),

    MelodyEvent(25.5, 0.5, d1, 74), MelodyEvent(26.0, 0.5, d2, 76), MelodyEvent(26.5, 1.0, d3, 80),
    MelodyEvent(27.5, 1.0, d6, 84, vib: true), MelodyEvent(28.5, 3.0, d5, 80, vib: true),
  ]

  // Exact original 8-bar Verse (`素胚勾勒出青花 笔锋浓转淡 / 瓶身描绘的牡丹 一如你初妆 / 冉冉檀香透过窗 心事我了然 / 宣纸上走笔至此搁一半`)
  // Exact 7-syllable + 5-syllable original rhythm on every 2-bar phrase!
  let originalVerse8Bars: [MelodyEvent] = [
    // Bars 0..1: 素胚勾勒出青花 (2 1 6. 1 1 6. 1) | 笔锋浓转淡 (1 6. 1 6. 5.)
    MelodyEvent(0.5, 0.5, d2, 78), MelodyEvent(1.0, 0.5, d1, 76), MelodyEvent(1.5, 0.5, d6L, 74),
    MelodyEvent(2.0, 0.5, d1, 78), MelodyEvent(2.5, 0.5, d1, 78), MelodyEvent(3.0, 0.5, d6L, 74),
    MelodyEvent(3.5, 1.0, d1, 78),
    MelodyEvent(5.0, 0.5, d1, 78), MelodyEvent(5.5, 0.5, d6L, 74), MelodyEvent(6.0, 0.5, d1, 78),
    MelodyEvent(6.5, 0.5, d6L, 74), MelodyEvent(7.0, 1.5, d5L, 76, vib: true),

    // Bars 2..3: 瓶身描绘的牡丹 (5. 1 3 5 5 3 5) | 一如你初妆 (5 3 2 1 1)
    MelodyEvent(8.5, 0.5, d5L, 74), MelodyEvent(9.0, 0.5, d1, 78), MelodyEvent(9.5, 0.5, d3, 82),
    MelodyEvent(10.0, 0.5, d5, 84), MelodyEvent(10.5, 0.5, d5, 82), MelodyEvent(11.0, 0.5, d3, 80),
    MelodyEvent(11.5, 1.0, d5, 84),
    MelodyEvent(13.0, 0.5, d5, 82), MelodyEvent(13.5, 0.5, d3, 80), MelodyEvent(14.0, 0.5, d2, 78),
    MelodyEvent(14.5, 0.5, d1, 76), MelodyEvent(15.0, 1.5, d1, 78, vib: true),

    // Bars 4..5: 冉冉檀香透过窗 (2 1 2 3 2 2 1) | 心事我了然 (2 1 6. 2 1)
    MelodyEvent(16.5, 0.5, d2, 80), MelodyEvent(17.0, 0.5, d1, 78), MelodyEvent(17.5, 0.5, d2, 80),
    MelodyEvent(18.0, 0.5, d3, 84), MelodyEvent(18.5, 0.5, d2, 80), MelodyEvent(19.0, 0.5, d2, 78),
    MelodyEvent(19.5, 1.0, d1, 78),
    MelodyEvent(21.0, 0.5, d2, 80), MelodyEvent(21.5, 0.5, d1, 78), MelodyEvent(22.0, 0.5, d6L, 76),
    MelodyEvent(22.5, 0.5, d2, 80), MelodyEvent(23.0, 1.5, d1, 80, vib: true),

    // Bars 6..7: 宣纸上走笔至此搁一半 (1 6. 1 1 6. 1 1 | 1 1)
    MelodyEvent(24.5, 0.5, d1, 78), MelodyEvent(25.0, 0.5, d6L, 76), MelodyEvent(25.5, 0.5, d1, 80),
    MelodyEvent(26.0, 0.5, d1, 80), MelodyEvent(26.5, 0.5, d6L, 76), MelodyEvent(27.0, 0.5, d1, 80),
    MelodyEvent(27.5, 0.5, d1, 80), MelodyEvent(28.0, 0.5, d1, 82), MelodyEvent(28.5, 2.8, d1, 82, vib: true),
  ]

  // Exact original 16-bar Chorus (`天青色等烟雨 而我在等你 ... 你眼带笑意`)
  // Exact syncopated original vocal rhythm down to the eighth note!
  let originalChorus16Bars: [MelodyEvent] = [
    // Half 1 (Bars 0..7)
    // 天青色等烟雨 (5 5 3 2 3 6. — 雨 lands on the signature syncopated 2.5!)
    MelodyEvent(0.0, 0.5, d5, 86), MelodyEvent(0.5, 0.5, d5, 84),
    MelodyEvent(1.0, 0.5, d3, 82), MelodyEvent(1.5, 0.5, d2, 80),
    MelodyEvent(2.0, 0.5, d3, 84), MelodyEvent(2.5, 1.5, d6L, 80, vib: true),
    // 而我在等你 (2 3 5 3 2)
    MelodyEvent(4.5, 0.5, d2, 80), MelodyEvent(5.0, 0.5, d3, 84),
    MelodyEvent(5.5, 1.0, d5, 88, vib: true), MelodyEvent(6.5, 0.5, d3, 82), MelodyEvent(7.0, 1.0, d2, 80, vib: true),

    // 炊烟袅袅升起 (5 5 3 2 3 5.)
    MelodyEvent(8.0, 0.5, d5, 86), MelodyEvent(8.5, 0.5, d5, 84),
    MelodyEvent(9.0, 0.5, d3, 82), MelodyEvent(9.5, 0.5, d2, 80),
    MelodyEvent(10.0, 0.5, d3, 84), MelodyEvent(10.5, 1.5, d5L, 80, vib: true),
    // 隔江千万里 (2 3 5 2 1)
    MelodyEvent(12.5, 0.5, d2, 80), MelodyEvent(13.0, 0.5, d3, 84),
    MelodyEvent(13.5, 1.0, d5, 88, vib: true), MelodyEvent(14.5, 0.5, d2, 82), MelodyEvent(15.0, 1.0, d1, 80, vib: true),

    // 在瓶底书汉隶仿前朝的飘逸 (1 2 3 5 6 5— 3 | 5 3 3 2 2——)
    MelodyEvent(16.0, 0.5, d1, 78), MelodyEvent(16.5, 0.5, d2, 80), MelodyEvent(17.0, 0.5, d3, 84),
    MelodyEvent(17.5, 0.5, d5, 86), MelodyEvent(18.0, 0.5, d6, 90), MelodyEvent(18.5, 1.0, d5, 84),
    MelodyEvent(19.5, 0.5, d3, 82),
    MelodyEvent(20.0, 0.5, d5, 84), MelodyEvent(20.5, 0.5, d3, 82), MelodyEvent(21.0, 0.5, d3, 80),
    MelodyEvent(21.5, 0.5, d2, 80), MelodyEvent(22.0, 2.0, d2, 80, vib: true),

    // 就当我为遇见你伏笔 (1 2 1 2 1 2 3 5 | 3———)
    MelodyEvent(24.0, 0.5, d1, 78), MelodyEvent(24.5, 0.5, d2, 80), MelodyEvent(25.0, 0.5, d1, 78),
    MelodyEvent(25.5, 0.5, d2, 80), MelodyEvent(26.0, 0.5, d1, 80), MelodyEvent(26.5, 0.5, d2, 82),
    MelodyEvent(27.0, 0.5, d3, 86), MelodyEvent(27.5, 0.5, d5, 88), MelodyEvent(28.0, 3.0, d3, 84, vib: true),

    // Half 2 (Bars 8..15)
    // 天青色等烟雨 而我在等你
    MelodyEvent(32.0, 0.5, d5, 88), MelodyEvent(32.5, 0.5, d5, 86),
    MelodyEvent(33.0, 0.5, d3, 84), MelodyEvent(33.5, 0.5, d2, 82),
    MelodyEvent(34.0, 0.5, d3, 86), MelodyEvent(34.5, 1.5, d6L, 82, vib: true),
    MelodyEvent(36.5, 0.5, d2, 82), MelodyEvent(37.0, 0.5, d3, 86),
    MelodyEvent(37.5, 1.0, d5, 90, vib: true), MelodyEvent(38.5, 0.5, d3, 84), MelodyEvent(39.0, 1.0, d2, 82, vib: true),

    // 月色被打捞起 晕开了结局
    MelodyEvent(40.0, 0.5, d5, 88), MelodyEvent(40.5, 0.5, d5, 86),
    MelodyEvent(41.0, 0.5, d3, 84), MelodyEvent(41.5, 0.5, d2, 82),
    MelodyEvent(42.0, 0.5, d3, 86), MelodyEvent(42.5, 1.5, d5L, 82, vib: true),
    MelodyEvent(44.5, 0.5, d2, 82), MelodyEvent(45.0, 0.5, d3, 86),
    MelodyEvent(45.5, 1.0, d5, 90, vib: true), MelodyEvent(46.5, 0.5, d2, 84), MelodyEvent(47.0, 1.0, d1, 82, vib: true),

    // 如传世的青花瓷自顾自美丽
    MelodyEvent(48.0, 0.5, d1, 80), MelodyEvent(48.5, 0.5, d2, 82), MelodyEvent(49.0, 0.5, d3, 86),
    MelodyEvent(49.5, 0.5, d5, 88), MelodyEvent(50.0, 0.5, d6, 92), MelodyEvent(50.5, 1.0, d5, 86),
    MelodyEvent(51.5, 0.5, d3, 84),
    MelodyEvent(52.0, 0.5, d5, 86), MelodyEvent(52.5, 0.5, d3, 84), MelodyEvent(53.0, 0.5, d3, 82),
    MelodyEvent(53.5, 0.5, d2, 82), MelodyEvent(54.0, 2.0, d2, 82, vib: true),

    // 你眼带笑意 (5. 3 2 2 1——)
    MelodyEvent(56.0, 0.5, d5L, 78), MelodyEvent(56.5, 0.5, d3, 86),
    MelodyEvent(57.0, 0.5, d2, 82), MelodyEvent(57.5, 0.5, d2, 80),
    MelodyEvent(58.0, 4.5, d1, 86, vib: true),
  ]

  // Exact original 8-bar Interlude (`3 5 6, 5 3 2, 1 2 5, 5 2 1 | 1 2 3, 2 1 6. 1, 2 3 6 5`)
  let originalInterlude8Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 78), MelodyEvent(0.5, 0.5, d5, 80), MelodyEvent(1.0, 1.5, d6, 84, vib: true),
    MelodyEvent(2.5, 0.5, d5, 76), MelodyEvent(3.0, 0.5, d3, 74), MelodyEvent(3.5, 0.5, d2, 72),
    MelodyEvent(4.0, 0.5, d1, 76), MelodyEvent(4.5, 0.5, d2, 78), MelodyEvent(5.0, 1.5, d5, 84, vib: true),
    MelodyEvent(6.5, 0.5, d5, 76), MelodyEvent(7.0, 0.5, d2, 74), MelodyEvent(7.5, 0.5, d1, 72),
    MelodyEvent(8.0, 0.5, d1, 76), MelodyEvent(8.5, 0.5, d2, 78), MelodyEvent(9.0, 1.0, d3, 82),
    MelodyEvent(10.0, 0.5, d2, 76), MelodyEvent(10.5, 0.5, d1, 74), MelodyEvent(11.0, 0.5, d6L, 72), MelodyEvent(11.5, 0.5, d1, 74),
    MelodyEvent(12.0, 0.5, d2, 78), MelodyEvent(12.5, 0.5, d3, 82), MelodyEvent(13.0, 1.0, d6, 86, vib: true),
    MelodyEvent(14.0, 2.0, d5, 82, vib: true),

    MelodyEvent(16.0, 0.5, d3, 78), MelodyEvent(16.5, 0.5, d5, 80), MelodyEvent(17.0, 1.5, d6, 84, vib: true),
    MelodyEvent(18.5, 0.5, d5, 76), MelodyEvent(19.0, 0.5, d3, 74), MelodyEvent(19.5, 0.5, d2, 72),
    MelodyEvent(20.0, 0.5, d1, 76), MelodyEvent(20.5, 0.5, d2, 78), MelodyEvent(21.0, 1.5, d5, 82, vib: true),
    MelodyEvent(22.5, 0.5, d3, 74), MelodyEvent(23.0, 1.0, d2, 72),
    MelodyEvent(24.0, 0.5, d1, 74), MelodyEvent(24.5, 0.5, d2, 76), MelodyEvent(25.0, 1.0, d3, 78),
    MelodyEvent(26.0, 0.5, d2, 72), MelodyEvent(26.5, 0.5, d1, 70), MelodyEvent(27.0, 1.0, d6L, 68),
    MelodyEvent(28.0, 3.2, d1, 76, vib: true),
  ]

  let outro4Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 70), MelodyEvent(0.5, 0.5, d5, 72), MelodyEvent(1.0, 1.5, d6, 74, vib: true),
    MelodyEvent(2.5, 0.5, d5, 68), MelodyEvent(3.0, 0.5, d3, 66), MelodyEvent(3.5, 0.5, d2, 64),
    MelodyEvent(4.0, 0.5, d1, 68), MelodyEvent(4.5, 0.5, d2, 70), MelodyEvent(5.0, 1.5, d5, 72, vib: true),
    MelodyEvent(6.5, 0.5, d3, 66), MelodyEvent(7.0, 1.0, d2, 64),
    MelodyEvent(8.0, 0.5, d1, 66), MelodyEvent(8.5, 0.5, d2, 68), MelodyEvent(9.0, 1.0, d3, 70),
    MelodyEvent(10.0, 0.5, d2, 64), MelodyEvent(10.5, 0.5, d1, 62), MelodyEvent(11.0, 1.0, d6L, 60),
    MelodyEvent(12.0, 3.8, d1, 66, vib: true),
  ]

  enum LeadTimbre { case piano, guzheng, dizi, pianoPlusGuzheng, pianoPlusDizi }

  func playLead(startBar: Int, events: [MelodyEvent], timbre: LeadTimbre, velDelta: Int = 0) {
    let baseBeat = Double(startBar * 4)
    for m in events {
      let ts = tm.sec(at: baseBeat + m.beat)
      let td = tm.sec(at: baseBeat + m.beat + m.dur) - ts
      let v = max(36, min(104, m.vel + velDelta))
      switch timbre {
      case .piano:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.12, velocity: v, humanizeMs: 6)
      case .guzheng:
        s.guzhengNote(pitch: m.pitch, startSec: ts, durationSec: td, velocity: v, vibrato: m.vib)
      case .dizi:
        s.fluteNote(channel: 3, pitch: m.pitch + 12, startSec: ts, durationSec: td, velocity: max(46, v - 10), scoopSemitones: m.scoop)
      case .pianoPlusGuzheng:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.12, velocity: v, humanizeMs: 6)
        s.guzhengNote(pitch: m.pitch, startSec: ts + 0.008, durationSec: td, velocity: max(40, v - 22), vibrato: false)
      case .pianoPlusDizi:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.12, velocity: max(46, v - 8), humanizeMs: 6)
        s.fluteNote(channel: 3, pitch: m.pitch + 12, startSec: ts + 0.010, durationSec: td, velocity: max(46, v - 12), scoopSemitones: m.scoop)
      }
    }
  }

  let introChords     = [cA, cFsm, cBm7, cE7, cA, cFsm, cD, cE7]
  let verseChords     = [cA, cFsm, cD, cA, cBm7, cFsm, cD, cE4]
  let chorusChords    = [
    cD, cE7, cCsm, cFsm, cBm7, cE7, cA, cEg,
    cD, cE7, cCsm, cFsm, cBm7, cE7, cA9, cA,
  ]
  let interludeChords = [cD, cE7, cCsm, cFsm, cBm7, cE7, cA9, cA]
  let outroChords     = [cBm7, cE7, cA9, cA]

  // 1. Exact Original Intro (Bars 0..7): Guzheng + Piano
  layPianoLeftHand(startBar: 0, chords: introChords, density: .light)
  playLead(startBar: 0, events: originalIntro8Bars, timbre: .guzheng)

  // 2. Verse 1A (Bars 8..15: 素胚勾勒...搁一半): Pure Solo Grand Piano
  layPianoLeftHand(startBar: 8, chords: verseChords, density: .light)
  playLead(startBar: 8, events: originalVerse8Bars, timbre: .piano)

  // 3. Verse 1B (Bars 16..23: 釉色渲染...去到我去不了的地方): Pure Grand Piano
  layPianoLeftHand(startBar: 16, chords: verseChords, density: .steady)
  playLead(startBar: 16, events: originalVerse8Bars, timbre: .piano, velDelta: 2)

  // 4. Chorus 1 (Bars 24..39: 天青色等烟雨...你眼带笑意): Pure Piano + subtle Guzheng shimmer
  layPianoLeftHand(startBar: 24, chords: chorusChords, density: .steady)
  playLead(startBar: 24, events: originalChorus16Bars, timbre: .pianoPlusGuzheng)

  // 5. Exact Original Interlude (Bars 40..47): Dizi Flute + Piano
  layPianoLeftHand(startBar: 40, chords: interludeChords, density: .light)
  playLead(startBar: 40, events: originalInterlude8Bars, timbre: .dizi)

  // 6. Verse 2A (Bars 48..55: 帘外芭蕉惹骤雨...被隐去): Guzheng + Piano
  layPianoLeftHand(startBar: 48, chords: verseChords, density: .steady)
  playLead(startBar: 48, events: originalVerse8Bars, timbre: .guzheng)

  // 7. Chorus 2 Finale (Bars 56..71: 天青色等烟雨...你眼带笑意): Pure Piano + Dizi Flute
  layPianoLeftHand(startBar: 56, chords: chorusChords, density: .warm)
  playLead(startBar: 56, events: originalChorus16Bars, timbre: .pianoPlusDizi, velDelta: 4)

  // 8. Reprise Interlude / Outro (Bars 72..83): Guzheng -> Pure Solo Piano fading to rest on A
  layPianoLeftHand(startBar: 72, chords: interludeChords, density: .light)
  playLead(startBar: 72, events: originalInterlude8Bars, timbre: .piano, velDelta: -6)
  layPianoLeftHand(startBar: 80, chords: outroChords, density: .ending)
  playLead(startBar: 80, events: outro4Bars, timbre: .piano, velDelta: -10)

  let endSec = tm.sec(at: 336.0) + 3.2
  return (s, endSec)
}

// ============================================================================
// TRACK 2: Chrysanthemum Terrace (《菊花台》 · Pure Piano with Xiao & Guzheng)
// Exact original Key (1 = F Major / D Minor, F4 = 65), steady original tempo (72 BPM),
// and exact original bar-by-bar melody & rhythm (including "是(5)" pickup & "北风" pickup!):
//   Intro (Piano + Xiao) -> Verse 1A (Pure Piano) -> Verse 1B (Piano + Xiao)
//   -> Chorus 1 (Pure Grand Piano) -> Interlude (Guzheng + Piano)
//   -> Verse 2 (Pure Piano + Guzheng) -> Chorus 2 (Pure Piano + Xiao) -> Outro (Pure Piano)
// ============================================================================
func buildChrysanthemumTerrace() -> (ScoreBuilder, Double) {
  let s = ScoreBuilder(seed: 200609)
  s.setupChannel(0, program: 0, volume: 102, pan: 64, expression: 106)  // Acoustic Grand Piano (primary voice)
  s.setupChannel(1, program: 107, volume: 86, pan: 72, expression: 100) // Guzheng (Koto)
  s.setupChannel(2, program: 46, volume: 52, pan: 70, expression: 90)   // Subtle Harp body for Guzheng
  s.setupChannel(4, program: 77, volume: 80, pan: 56, expression: 94)   // Mournful Xiao (Shakuhachi)

  // Scale degrees in F Major (1 = F4 = 65)
  let d6L = 62 // D4  (6.)
  let d7L = 64 // E4  (7.)
  let d1  = 65 // F4  (1)
  let d2  = 67 // G4  (2)
  let d3  = 69 // A4  (3)
  let d5  = 72 // C5  (5)
  let d6  = 74 // D5  (6)
  let d1H = 77 // F5  (1')
  let d2H = 79 // G5  (2')
  let d3H = 81 // A5  (3')

  // Strictly steady original 72 BPM; gentle natural ritardando only on final 2 bars.
  // Total: 52 bars = 208 beats (~177s, ~2m57s)
  let tm = TempoMap(points: [
    (0, 72),
    (198, 72),
    (206, 61),
    (212, 56),
  ])

  let cF    = PianoChord(bass: 41, tones: [48, 53, 57, 60])
  let cF9   = PianoChord(bass: 41, tones: [48, 53, 55, 60])
  let cCe   = PianoChord(bass: 40, tones: [48, 52, 55, 60])
  let cDm7  = PianoChord(bass: 38, tones: [45, 50, 53, 57])
  let cAm7  = PianoChord(bass: 45, tones: [52, 55, 57, 60])
  let cBb   = PianoChord(bass: 46, tones: [50, 53, 58, 62])
  let cBbm6 = PianoChord(bass: 46, tones: [53, 55, 58, 61]) // Pure textbook Bbm6 (Bb-Db-F-G)
  let cGm7  = PianoChord(bass: 43, tones: [50, 53, 55, 58])
  let cC7   = PianoChord(bass: 36, tones: [43, 48, 52, 55])
  let cC4   = PianoChord(bass: 36, tones: [43, 48, 53, 55])

  enum BalladDensity { case light, steady, warm, ending }

  func layBalladLeftHand(startBar: Int, chords: [PianoChord], density: BalladDensity) {
    for (idx, ch) in chords.enumerated() {
      let bar = startBar + idx
      let b0 = Double(bar * 4)
      let t0 = tm.sec(at: b0)
      let tEnd = tm.sec(at: b0 + 4.0)
      let barDur = tEnd - t0

      s.pedal(channel: 0, startSec: t0, endSec: tEnd)

      if density == .ending && idx >= chords.count - 2 {
        s.note(channel: 0, pitch: ch.bass, startSec: t0, durationSec: barDur * 1.45, velocity: 52, humanizeMs: 7)
        s.rolledChord(channel: 0, pitches: ch.tones, startSec: t0 + 0.06, durationSec: barDur * 1.45, velocity: 48, spreadSec: 0.065)
        continue
      }

      let bassVel = (density == .warm) ? 62 : (density == .steady ? 56 : 50)
      s.note(channel: 0, pitch: ch.bass, startSec: t0, durationSec: barDur * 0.94, velocity: bassVel, humanizeMs: 6)

      let pattern: [(Double, Int, Int)] = (density == .light)
        ? [(1.0, 0, -10), (2.0, 1, -6), (3.0, 2, -10)]
        : [(0.5, 0, -14), (1.0, 1, -8), (2.0, 2, -6), (2.5, 1, -14), (3.0, 3, -10), (3.5, 2, -14)]

      for (off, tIdx, vDelta) in pattern {
        let ts = tm.sec(at: b0 + off)
        s.note(channel: 0, pitch: ch.tones[tIdx % ch.tones.count], startSec: ts, durationSec: 1.10, velocity: max(30, bassVel + vDelta), humanizeMs: 7)
      }
    }
  }

  // Faithful 4-bar opening / interlude theme
  let intro4Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 74), MelodyEvent(0.5, 0.5, d3, 72), MelodyEvent(1.0, 0.5, d2, 70), MelodyEvent(1.5, 2.0, d3, 76, vib: true),
    MelodyEvent(4.0, 0.5, d3, 74), MelodyEvent(4.5, 0.5, d5, 78), MelodyEvent(5.0, 0.5, d3, 74), MelodyEvent(5.5, 0.5, d2, 72), MelodyEvent(6.0, 2.0, d3, 76, vib: true),
    MelodyEvent(8.0, 0.5, d1, 72), MelodyEvent(8.5, 0.5, d2, 74), MelodyEvent(9.0, 1.0, d3, 78), MelodyEvent(10.0, 1.0, d5, 80, vib: true), MelodyEvent(11.0, 1.0, d3, 74),
    MelodyEvent(12.0, 3.4, d2, 72, vib: true),
  ]

  let outro4Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 70), MelodyEvent(0.5, 0.5, d3, 68), MelodyEvent(1.0, 0.5, d2, 66), MelodyEvent(1.5, 2.0, d3, 72, vib: true),
    MelodyEvent(4.0, 0.5, d3, 70), MelodyEvent(4.5, 0.5, d5, 74), MelodyEvent(5.0, 0.5, d3, 70), MelodyEvent(5.5, 0.5, d2, 68), MelodyEvent(6.0, 2.0, d1, 70, vib: true),
    MelodyEvent(8.0, 0.5, d1, 66), MelodyEvent(8.5, 0.5, d2, 68), MelodyEvent(9.0, 1.0, d3, 70), MelodyEvent(10.0, 1.0, d2, 66),
    MelodyEvent(12.0, 3.8, d1, 66, vib: true),
  ]

  // Exact original 8-bar Verse A (`你的泪光 柔弱中带伤 ... 凝结成了霜 是谁在阁楼上 冰冷的绝望`)
  // Includes the exact original "是(5)" pickup at beat 23.5!
  let verseA8Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 78), MelodyEvent(0.5, 0.5, d3, 76), MelodyEvent(1.0, 0.5, d2, 74), MelodyEvent(1.5, 2.0, d3, 80, vib: true),
    MelodyEvent(4.0, 0.5, d3, 78), MelodyEvent(4.5, 0.5, d5, 82), MelodyEvent(5.0, 0.5, d3, 78), MelodyEvent(5.5, 0.5, d2, 74), MelodyEvent(6.0, 2.0, d3, 80, vib: true),
    MelodyEvent(8.0, 0.5, d1, 74), MelodyEvent(8.5, 0.5, d1, 74), MelodyEvent(9.0, 0.5, d2, 76), MelodyEvent(9.5, 0.5, d3, 80), MelodyEvent(10.0, 1.0, d5, 84, vib: true), MelodyEvent(11.0, 1.0, d3, 78),
    MelodyEvent(12.0, 0.5, d2, 76), MelodyEvent(12.5, 0.5, d2, 74), MelodyEvent(13.0, 0.5, d1, 72), MelodyEvent(13.5, 2.5, d2, 78, vib: true),

    MelodyEvent(16.0, 0.5, d3, 78), MelodyEvent(16.5, 0.5, d5, 82), MelodyEvent(17.0, 1.0, d6, 86, vib: true), MelodyEvent(18.0, 2.0, d5, 82, vib: true),
    MelodyEvent(20.0, 0.5, d6, 84), MelodyEvent(20.5, 0.5, d5, 82), MelodyEvent(21.0, 0.5, d5, 80), MelodyEvent(21.5, 0.5, d3, 78), MelodyEvent(22.0, 1.5, d5, 82, vib: true),
    MelodyEvent(23.5, 0.5, d5, 80), // Exact pickup "是"
    MelodyEvent(24.0, 0.5, d3, 78), MelodyEvent(24.5, 0.5, d2, 76), MelodyEvent(25.0, 0.5, d3, 78), MelodyEvent(25.5, 0.5, d5, 82), MelodyEvent(26.0, 1.0, d3, 78), MelodyEvent(27.0, 1.0, d2, 76),
    MelodyEvent(28.0, 0.5, d2, 76), MelodyEvent(28.5, 0.5, d2, 74), MelodyEvent(29.0, 0.5, d1, 74), MelodyEvent(29.5, 2.5, d2, 78, vib: true),
  ]

  // Exact original 8-bar Verse B (`雨轻轻弹 朱红色的窗 ... 随风飘散你的模样` + pickup `1 2` into Chorus)
  let verseB8Bars: [MelodyEvent] = [
    MelodyEvent(0.0, 0.5, d3, 80), MelodyEvent(0.5, 0.5, d3, 78), MelodyEvent(1.0, 0.5, d2, 76), MelodyEvent(1.5, 2.0, d3, 82, vib: true),
    MelodyEvent(4.0, 0.5, d3, 80), MelodyEvent(4.5, 0.5, d5, 84), MelodyEvent(5.0, 0.5, d3, 80), MelodyEvent(5.5, 0.5, d2, 76), MelodyEvent(6.0, 2.0, d3, 82, vib: true),
    MelodyEvent(8.0, 0.5, d1, 76), MelodyEvent(8.5, 0.5, d1, 76), MelodyEvent(9.0, 0.5, d2, 78), MelodyEvent(9.5, 0.5, d3, 82), MelodyEvent(10.0, 1.0, d5, 86, vib: true), MelodyEvent(11.0, 1.0, d3, 80),
    MelodyEvent(12.0, 0.5, d2, 78), MelodyEvent(12.5, 0.5, d2, 76), MelodyEvent(13.0, 0.5, d1, 74), MelodyEvent(13.5, 2.5, d2, 80, vib: true),

    MelodyEvent(16.0, 0.5, d3, 80), MelodyEvent(16.5, 0.5, d5, 84), MelodyEvent(17.0, 1.0, d6, 88, vib: true), MelodyEvent(18.0, 2.0, d5, 84, vib: true),
    MelodyEvent(20.0, 0.5, d6, 86), MelodyEvent(20.5, 0.5, d5, 84), MelodyEvent(21.0, 0.5, d5, 82), MelodyEvent(21.5, 0.5, d3, 80), MelodyEvent(22.0, 2.0, d5, 84, vib: true),
    MelodyEvent(24.0, 0.5, d3, 80), MelodyEvent(24.5, 0.5, d2, 78), MelodyEvent(25.0, 0.5, d3, 80), MelodyEvent(25.5, 0.5, d5, 84), MelodyEvent(26.0, 1.0, d3, 80), MelodyEvent(27.0, 1.0, d2, 78),
    MelodyEvent(28.0, 0.5, d2, 78), MelodyEvent(28.5, 2.2, d1, 82, vib: true),
    MelodyEvent(31.0, 0.5, d1, 78), MelodyEvent(31.5, 0.5, d2, 82), // Exact pickup "菊花"
  ]

  // Exact original 8-bar Chorus (`菊花残 满地伤 你的笑容已泛黄 / 花落人断肠 我心事静静躺 / 北风乱 夜未央 你的影子剪不断 / 徒留我孤单 在湖面成双`)
  let chorus8Bars: [MelodyEvent] = [
    // Bar 0: (菊花) 残 满地伤 你
    MelodyEvent(0.0, 1.0, d3, 86, vib: true),
    MelodyEvent(1.0, 0.5, d3, 84), MelodyEvent(1.5, 0.5, d5, 88),
    MelodyEvent(2.0, 1.5, d6, 92, vib: true), MelodyEvent(3.5, 0.5, d6, 86),

    // Bar 1: 的笑容已泛黄
    MelodyEvent(4.0, 0.5, d3H, 94), MelodyEvent(4.5, 0.5, d2H, 90),
    MelodyEvent(5.0, 0.5, d1H, 88), MelodyEvent(5.5, 0.5, d1H, 86),
    MelodyEvent(6.0, 1.0, d6, 86, vib: true), MelodyEvent(7.0, 1.0, d5, 82, vib: true),

    // Bar 2: 花落人断肠
    MelodyEvent(8.0, 0.5, d6, 86), MelodyEvent(8.5, 0.5, d5, 84),
    MelodyEvent(9.0, 1.0, d3, 84, vib: true), MelodyEvent(10.0, 0.5, d2, 80), MelodyEvent(10.5, 1.5, d1, 82, vib: true),

    // Bar 3: 我心事静静躺 + even pickup "北风" (1 2)
    MelodyEvent(12.0, 0.5, d6L, 76), MelodyEvent(12.5, 0.5, d1, 80), MelodyEvent(13.0, 0.5, d2, 82),
    MelodyEvent(13.5, 0.5, d2, 80), MelodyEvent(14.0, 0.5, d1, 78), MelodyEvent(14.5, 0.5, d2, 82),
    MelodyEvent(15.0, 0.5, d1, 78), MelodyEvent(15.5, 0.5, d2, 82),

    // Bar 4: (北风) 乱 夜未央 你
    MelodyEvent(16.0, 1.0, d3, 88, vib: true),
    MelodyEvent(17.0, 0.5, d3, 86), MelodyEvent(17.5, 0.5, d5, 90),
    MelodyEvent(18.0, 1.5, d6, 94, vib: true), MelodyEvent(19.5, 0.5, d6, 88),

    // Bar 5: 的影子剪不断 (over Bbm6!)
    MelodyEvent(20.0, 0.5, d3H, 96), MelodyEvent(20.5, 0.5, d2H, 92),
    MelodyEvent(21.0, 0.5, d1H, 90), MelodyEvent(21.5, 0.5, d1H, 88),
    MelodyEvent(22.0, 1.0, d2H, 92, vib: true), MelodyEvent(23.0, 1.0, d1H, 88, vib: true),

    // Bar 6: 徒留我孤单
    MelodyEvent(24.0, 0.5, d5, 84), MelodyEvent(24.5, 0.5, d5, 82),
    MelodyEvent(25.0, 1.0, d3, 82, vib: true), MelodyEvent(26.0, 0.5, d7L, 78), MelodyEvent(26.5, 1.5, d1, 80, vib: true),

    // Bar 7: 在湖面成双
    MelodyEvent(28.0, 0.5, d1, 78), MelodyEvent(28.5, 0.5, d2, 80),
    MelodyEvent(29.0, 1.0, d3, 84, vib: true), MelodyEvent(30.0, 0.5, d2, 80), MelodyEvent(30.5, 2.0, d1, 84, vib: true),
  ]

  enum BalladTimbre { case piano, xiao, guzheng, pianoPlusXiao, pianoPlusGuzheng }

  func playLead(startBar: Int, events: [MelodyEvent], timbre: BalladTimbre, velDelta: Int = 0) {
    let baseBeat = Double(startBar * 4)
    for m in events {
      let ts = tm.sec(at: baseBeat + m.beat)
      let td = tm.sec(at: baseBeat + m.beat + m.dur) - ts
      let v = max(36, min(104, m.vel + velDelta))
      switch timbre {
      case .piano:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.15, velocity: v, humanizeMs: 7)
      case .xiao:
        s.fluteNote(channel: 4, pitch: m.pitch, startSec: ts, durationSec: td, velocity: max(46, v - 6), scoopSemitones: -0.25)
      case .guzheng:
        s.guzhengNote(pitch: m.pitch, startSec: ts, durationSec: td, velocity: v, vibrato: m.vib)
      case .pianoPlusXiao:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.15, velocity: max(46, v - 8), humanizeMs: 7)
        s.fluteNote(channel: 4, pitch: m.pitch, startSec: ts + 0.010, durationSec: td, velocity: max(46, v - 10), scoopSemitones: -0.20)
      case .pianoPlusGuzheng:
        s.note(channel: 0, pitch: m.pitch, startSec: ts, durationSec: td * 1.15, velocity: v, humanizeMs: 7)
        s.guzhengNote(pitch: m.pitch, startSec: ts + 0.008, durationSec: td, velocity: max(40, v - 22), vibrato: false)
      }
    }
  }

  let introChords  = [cF, cCe, cDm7, cC4]
  let verseAChords = [cF, cCe, cDm7, cGm7, cBb, cAm7, cGm7, cC7]
  let verseBChords = [cF, cCe, cDm7, cGm7, cBb, cAm7, cGm7, cF]
  let chorusChords = [cF, cDm7, cBb, cC7, cF, cBbm6, cAm7, cF]
  let outroChords  = [cF, cBbm6, cF9, cF]

  // 1. Intro (Bars 0..3): Gentle Xiao + Pure Piano
  layBalladLeftHand(startBar: 0, chords: introChords, density: .light)
  playLead(startBar: 0, events: intro4Bars, timbre: .xiao)

  // 2. Verse 1A (Bars 4..11): Pure Solo Grand Piano
  layBalladLeftHand(startBar: 4, chords: verseAChords, density: .light)
  playLead(startBar: 4, events: verseA8Bars, timbre: .piano)

  // 3. Verse 1B (Bars 12..19): Pure Grand Piano + gentle Xiao
  layBalladLeftHand(startBar: 12, chords: verseBChords, density: .steady)
  playLead(startBar: 12, events: verseB8Bars, timbre: .pianoPlusXiao)

  // 4. Chorus 1 (Bars 20..27): Pure Singing Grand Piano
  layBalladLeftHand(startBar: 20, chords: chorusChords, density: .steady)
  playLead(startBar: 20, events: chorus8Bars, timbre: .piano, velDelta: 4)

  // 5. Quiet Interlude (Bars 28..31): Pure Guzheng + Piano
  layBalladLeftHand(startBar: 28, chords: introChords, density: .light)
  playLead(startBar: 28, events: intro4Bars, timbre: .guzheng)

  // 6. Verse 2 (Bars 32..39): Pure Piano + delicate Guzheng
  layBalladLeftHand(startBar: 32, chords: verseBChords, density: .steady)
  playLead(startBar: 32, events: verseB8Bars, timbre: .pianoPlusGuzheng)

  // 7. Chorus 2 Finale (Bars 40..47): Pure Piano + mournful Xiao
  layBalladLeftHand(startBar: 40, chords: chorusChords, density: .warm)
  playLead(startBar: 40, events: chorus8Bars, timbre: .pianoPlusXiao, velDelta: 4)

  // 8. Outro (Bars 48..51): Pure Solo Grand Piano resting peacefully on F
  layBalladLeftHand(startBar: 48, chords: outroChords, density: .ending)
  playLead(startBar: 48, events: outro4Bars, timbre: .piano, velDelta: -8)

  let endSec = tm.sec(at: 208.0) + 3.5
  return (s, endSec)
}

// ============================================================================
// CLI Entrypoint: swift scripts/compose-lobby-bgm.swift <out-dir>
// ============================================================================
let args = CommandLine.arguments
guard args.count >= 2 else {
  fputs("Usage: compose-lobby-bgm.swift <out-dir>\n", stderr)
  exit(1)
}
let outDir = args[1]
try FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let tracks: [(name: String, build: () -> (ScoreBuilder, Double), wet: Float, shelfCut: Float)] = [
  ("qinghua-ci-raw.wav", buildBlueAndWhitePorcelain, 26.0, -3.5),
  ("juhua-tai-raw.wav", buildChrysanthemumTerrace, 30.0, -3.8),
]

for t in tracks {
  let (score, dur) = t.build()
  let path = (outDir as NSString).appendingPathComponent(t.name)
  try renderScoreToWav(builder: score, totalDurationSec: dur, reverbWet: t.wet, highShelfCutDb: t.shelfCut, outputWavPath: path)
  print("[lobby-synth] wrote \(path) (\(String(format: "%.1f", dur))s)")
}
