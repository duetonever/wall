class_name FoleyAudio
extends Node

const KEYS: Array[String] = [
	"attack", "break", "crumble", "destroy", "fall", "hurt",
	"impact", "land", "shatter", "switch", "thud",
]
const POOL_SIZE := 10

var _streams: Dictionary[String, AudioStream] = {}
var _players: Array[AudioStreamPlayer] = []
var _next := 0


func _ready() -> void:
	for key in KEYS:
		var path := "res://assets/audio/foley/foley_%s.ogg" % key
		if ResourceLoader.exists(path):
			var stream := load(path) as AudioStream
			if stream:
				_streams[key] = stream
	for i in POOL_SIZE:
		var player := AudioStreamPlayer.new()
		add_child(player)
		_players.append(player)


func play_sfx(key: String, volume_db: float = -4.0, pitch_jitter: float = 0.08) -> void:
	key = key.trim_prefix("foley_")
	if not _streams.has(key) or _players.is_empty():
		return
	# Prefer an idle voice. At saturation, steal the next voice in rotation.
	for offset in POOL_SIZE:
		var index := (_next + offset) % POOL_SIZE
		if not _players[index].playing:
			_next = index
			break
	var player := _players[_next]
	_next = (_next + 1) % POOL_SIZE
	player.stream = _streams[key]
	player.volume_db = volume_db
	var jitter := clampf(pitch_jitter, 0.0, 0.95)
	player.pitch_scale = randf_range(1.0 - jitter, 1.0 + jitter)
	player.play()


func play_collapse() -> void:
	play_sfx("destroy")
	play_sfx("crumble", -7.0)


func play_brick_impact() -> void:
	play_sfx("impact", -8.0)


func play_pry() -> void:
	play_sfx("break")


func play_throw() -> void:
	play_sfx("attack")


func play_spell() -> void:
	play_sfx("fall", -5.0, 0.15)


func play_enemy_hit() -> void:
	play_sfx("hurt", -7.0)


func play_shield_shatter() -> void:
	play_sfx("shatter")
	play_sfx("land", -8.0)


func play_gate_hit() -> void:
	play_sfx("thud")


func play_ui_switch() -> void:
	play_sfx("switch", -6.0, 0.0)
