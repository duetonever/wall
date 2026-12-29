class_name EnemyAgent
extends Node3D

## Set kind, lane and lateral_offset before adding the agent to the scene.
signal died(agent: EnemyAgent, killer_source: String)
signal gate_attacked(damage: float, world_pos: Vector3)
signal boss_shield_shattered(agent: EnemyAgent)
signal boss_enraged(agent: EnemyAgent)

const GROUP := &"siege_enemies"
const SHIELD_LIMIT := 240.0
const GATE_Z := 3.8
const SPAWN_Z := -42.0
const MODELS: Dictionary[String, PackedScene] = {
	"shield_guard": preload("res://assets/enemies/enemy_shield_guard.glb"),
	"sapper": preload("res://assets/enemies/enemy_sapper.glb"),
	"skull_runner": preload("res://assets/enemies/enemy_skull_runner.glb"),
	"ram": preload("res://assets/siege/enemy_ram.glb"),
	"mantlet": preload("res://assets/siege/enemy_mantlet.glb"),
	"iron_king": preload("res://assets/enemies/enemy_iron_king.glb"),
}

@export_enum("shield_guard", "sapper", "skull_runner", "ram", "mantlet", "iron_king")
var kind: String = "shield_guard"
@export_range(0, 2) var lane: int = 1
@export_range(-1.5, 1.5) var lateral_offset: float = randf_range(-0.65, 0.65)

var max_hp: float
var hp: float
var speed: float
var attack_damage: float
var hit_radius := 0.46
var hit_height := 1.9
var shield_active := false
var shield_stress := 0.0
var armor_break_timer := 0.0
var phase_2_triggered := false
var pin_time := 0.0
var frost_timer := 0.0
var slow_factor := 1.0
var pull_target := Vector3.ZERO
var pull_timer := 0.0

var _model: Node3D
var _player: AnimationPlayer
var _shield: MeshInstance3D
var _meshes: Array[MeshInstance3D] = []
var _flash := StandardMaterial3D.new()
var _flash_time := 0.0
var _bar: Node3D
var _fill: QuadMesh
var _bar_width := 1.25
var _attack_timer := 0.0
var _pose_time := 0.0
var _knock_velocity := Vector3.ZERO


func _ready() -> void:
	lane = clampi(lane, 0, WallContract.LANE_X.size() - 1)
	match kind:
		"iron_king":
			_set_stats(1250.0, 1.65, 42.0, 0.82, 2.8)
			shield_active = true
			_bar_width = 2.6
		"ram":
			_set_stats(420.0, 1.4, 50.0, 1.15, 2.5)
		"mantlet":
			_set_stats(290.0, 1.8, 15.0, 1.05, 2.4)
		"skull_runner":
			_set_stats(70.0, 5.4, 8.0, 0.4, 1.8)
		"sapper":
			_set_stats(95.0, 3.6, 24.0, 0.46, 1.9)
		_:
			kind = "shield_guard"
			_set_stats(155.0, 2.25, 14.0, 0.55, 2.0)
	global_position = Vector3(_lane_x(), 0.02, SPAWN_Z)
	_model = MODELS[kind].instantiate() as Node3D
	add_child(_model)
	var players := _model.find_children("*", "AnimationPlayer", true, false)
	if not players.is_empty():
		_player = players[0] as AnimationPlayer
	_shield = _model.find_child("BossShield", true, false) as MeshInstance3D
	for child in _model.find_children("*", "MeshInstance3D", true, false):
		_meshes.append(child as MeshInstance3D)
	_flash.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_flash.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_flash.albedo_color = Color(1.0, 0.58, 0.35, 0.65)
	_build_bar()
	_play(&"Idle_Combat")
	add_to_group(GROUP)


func _set_stats(health: float, pace: float, damage: float, radius: float, height: float) -> void:
	max_hp = health
	hp = max_hp
	speed = pace
	attack_damage = damage
	hit_radius = radius
	hit_height = height


func _lane_x() -> float:
	return WallContract.LANE_X[lane] + lateral_offset


func _physics_process(delta: float) -> void:
	armor_break_timer = maxf(0.0, armor_break_timer - delta)
	_attack_timer = maxf(0.0, _attack_timer - delta)
	_pose_time = maxf(0.0, _pose_time - delta)
	if _flash_time > 0.0:
		_flash_time -= delta
		if _flash_time <= 0.0:
			_set_flash(false)

	pin_time = maxf(0.0, pin_time - delta)
	var pos := global_position
	var step := speed * slow_factor * delta
	if pull_timer > 0.0:
		pos = pos.move_toward(pull_target, 7.5 * delta)
		pull_timer = maxf(0.0, pull_timer - delta)
	elif pin_time <= 0.0:
		pos = pos.move_toward(Vector3(_lane_x(), pos.y, GATE_Z), step)
	pos += _knock_velocity * delta
	pos.z = minf(pos.z, GATE_Z)
	_knock_velocity = _knock_velocity.move_toward(Vector3.ZERO, 18.0 * delta)
	global_position = pos
	frost_timer = maxf(0.0, frost_timer - delta)
	if frost_timer == 0.0:
		slow_factor = 1.0

	if _pose_time > 0.0:
		return
	if pull_timer > 0.0 or pin_time > 0.0:
		_play(&"Idle_Combat")
	elif pos.z < GATE_Z - 0.01:
		_play(&"Running_A" if speed >= 3.0 or phase_2_triggered else &"Walk")
	elif _attack_timer <= 0.0:
		_attack_timer = 1.6
		_pose_time = 1.15
		_play(&"Attack_Slam" if kind == "iron_king" else &"Attack_Swing", true)
		gate_attacked.emit(attack_damage, pos + Vector3.UP)
	else:
		_play(&"Idle_Combat")


func _play(clip: StringName, restart: bool = false) -> void:
	# Ram and mantlet are static siege models.
	if not _player or not _player.has_animation(clip):
		return
	if restart or _player.current_animation != clip or not _player.is_playing():
		_player.play(clip, 0.12)


func apply_slow(duration: float, factor: float = 0.45) -> void:
	if duration > 0.0 and hp > 0.0:
		frost_timer = maxf(frost_timer, duration)
		slow_factor = minf(slow_factor, clampf(factor, 0.0, 1.0))


func apply_vortex_pull(center: Vector3, duration: float) -> void:
	if duration > 0.0 and hp > 0.0:
		pull_target = Vector3(center.x, global_position.y, minf(center.z, GATE_Z))
		pull_timer = duration


func apply_damage(raw_amount: float, source_kind: String, is_collapse: bool = false,
		knockback: Vector3 = Vector3.ZERO) -> float:
	if hp <= 0.0 or raw_amount <= 0.0:
		return 0.0
	var damage := raw_amount
	if shield_active:
		shield_stress += raw_amount
		if not is_collapse:
			damage *= 0.35
		if is_collapse or shield_stress >= SHIELD_LIMIT:
			_break_shield()
	elif armor_break_timer > 0.0:
		damage *= 1.6

	var dealt := minf(hp, damage)
	hp -= dealt
	_knock_velocity += Vector3(knockback.x, 0.0, knockback.z)
	_update_bar()
	_set_flash(true)
	_flash_time = 0.12
	if hp <= 0.0:
		_die(source_kind)
		return dealt
	_play(&"Hit_A", true)
	_pose_time = 0.36
	if kind == "iron_king" and not phase_2_triggered and hp <= max_hp * 0.60:
		phase_2_triggered = true
		speed *= 1.25
		attack_damage *= 1.3
		var ember := OmniLight3D.new()
		ember.position.y = 1.6
		ember.light_color = Color(1.0, 0.19, 0.035)
		ember.light_energy = 1.3
		ember.omni_range = 3.6
		add_child(ember)
		boss_enraged.emit(self)
	return dealt


func _break_shield() -> void:
	shield_active = false
	armor_break_timer = 10.0
	if _shield:
		_shield.hide()
		var bounds := _shield.get_aabb()
		var piece := RigidBody3D.new()
		piece.name = "DetachedBossShield"
		piece.collision_layer = 0
		piece.collision_mask = 1
		var visual := MeshInstance3D.new()
		visual.mesh = _shield.mesh
		visual.position = -bounds.get_center()
		piece.add_child(visual)
		var collider := CollisionShape3D.new()
		var box := BoxShape3D.new()
		box.size = bounds.size
		collider.shape = box
		piece.add_child(collider)
		get_parent().add_child(piece)
		piece.global_transform = _shield.global_transform.translated_local(bounds.get_center())
		piece.apply_central_impulse(Vector3(5.0, 5.6, -2.0))
		piece.angular_velocity = Vector3(6.0, 8.0, -4.5)
		piece.create_tween().tween_callback(piece.queue_free).set_delay(7.0)
	boss_shield_shattered.emit(self)


func _die(source: String) -> void:
	set_physics_process(false)
	remove_from_group(GROUP)
	_bar.hide()
	_play(&"Die", true)
	var fade := create_tween()
	fade.tween_callback(_set_flash.bind(false)).set_delay(0.12)
	fade.tween_interval(1.38)
	fade.tween_method(_fade_model, 0.0, 1.0, 0.7)
	fade.tween_callback(queue_free)
	died.emit(self, source)


func _set_flash(enabled: bool) -> void:
	for mesh in _meshes:
		mesh.material_overlay = _flash if enabled else null


func _fade_model(amount: float) -> void:
	for mesh in _meshes:
		mesh.transparency = amount


func _build_bar() -> void:
	_bar = Node3D.new()
	_bar.position.y = hit_height + 0.35
	add_child(_bar)
	_bar_quad(Vector2(_bar_width + 0.07, 0.16), Color("150f19"))
	_fill = _bar_quad(Vector2(_bar_width, 0.10), Color("ec4740"))
	_update_bar()


func _bar_quad(size: Vector2, color: Color) -> QuadMesh:
	var mat := StandardMaterial3D.new()
	mat.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = color
	var quad := QuadMesh.new()
	quad.size = size
	quad.material = mat
	var instance := MeshInstance3D.new()
	instance.mesh = quad
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_bar.add_child(instance)
	return quad


func _update_bar() -> void:
	var width := _bar_width * hp / max_hp
	_fill.size.x = maxf(0.001, width)
	_fill.center_offset = Vector3((width - _bar_width) * 0.5, 0.0, 0.015)
	(_fill.material as StandardMaterial3D).albedo_color = Color("f5b942") if shield_active else Color("ec4740")
