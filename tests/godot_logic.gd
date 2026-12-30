extends SceneTree
## Micro-benchmark for SiegeHUD.update_status and WallStructure.hide_obstructions.
## Loads the real main scene and drives only the public methods, so this file runs
## unchanged on the original scripts and on an optimized build. No
## candidate-only state is read: every result is checked against the documented
## output format and against the sight-line rule recomputed from scratch.
##
##   godot --headless --fixed-fps 60 --path godot -s ../tests/godot_logic.gd
##
## fixed  = identical inputs back to back (the frame where nothing moved)
## dynamic = alternating inputs (the frame where something did)

const GOLD := Color("f2d393")
const LOW_SHARE := Color("ff987e")
const STAGE := "res://scenes/world/citadel_test_stage.tscn"

var tag := "run"
var batches := 7
var iters := 1200
var hud: Node
var wall: Node
var checks := 0
var failures := 0
var results := {}


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var game = load(STAGE).instantiate()
	root.add_child(game)
	current_scene = game
	for _i in 30:
		await physics_frame
	hud = game.hud
	wall = game.wall_structure
	wall.set_highlighted_lane(1)
	var pairs := _wall_pairs()
	results["hud_fixed"] = _time_hud(_hud_fixed(), false)
	results["hud_dynamic"] = _time_hud(_hud_dynamic(), true)
	results["wall_fixed"] = _time_wall([pairs[0]], false)
	results["wall_dynamic"] = _time_wall(pairs, true)
	_validate_hud()
	_validate_wall(pairs)
	_report()


# ------------------------------------------------------------------- workload

func _hud_fixed() -> Array:
	return [["第一夜 · 先锋围城", 412.6, 500.0, 17, 21, 2, 63.4, true]]


func _hud_dynamic() -> Array:
	var titles := [
		"白昼  ·  找补给，布一处陷阱，再迎战",
		"黄昏预警 · 12.4 秒后召回",
		"黄昏预警 · 11.3 秒后召回",
		"第一夜 · 先锋围城",
		"第二夜 · 联军攻城",
		"黎明休整 · 城防重建",
	]
	var shares := [0.0, 41.5, 63.4, 78.2, 55.0, 91.0]
	var flags := [false, true, true, true, true, true]
	var sets: Array = []
	for i in titles.size():
		sets.append([titles[i], 500.0 - i * 13.7, 500.0, 26 - i * 3, 28 - i * 2,
				2 - i % 2, shares[i], flags[i]])
	return sets


func _wall_pairs() -> Array:
	var bays: Array = wall.get("_bays")
	var mid: Vector3 = bays[mini(1, bays.size() - 1)].get("origin")
	var left: Vector3 = bays[0].get("origin")
	return [
		# Sight line straight through the centre bay: modules in between hide.
		[mid + Vector3(0.0, 1.5, -6.5), mid + Vector3(0.0, 1.1, 6.0)],
		# Deck side, nothing in the sight line: every module stays visible.
		[mid + Vector3(0.4, 3.2, 7.6), mid + Vector3(0.0, 0.9, 3.2)],
		# Diagonal across the left bay.
		[left + Vector3(-3.4, 2.4, -4.5), left + Vector3(2.2, 0.8, 5.0)],
	]


func _apply_hud(s: Array) -> void:
	hud.update_status(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7])


# -------------------------------------------------------------------- timing

func _time_hud(sets: Array, cycle: bool) -> Dictionary:
	var count := sets.size()
	for i in 200:
		var warm: Array = sets[i % count] if cycle else sets[0]
		_apply_hud(warm)
	var samples := PackedFloat64Array()
	var batch_medians: Array[float] = []
	for b in batches:
		var start := samples.size()
		for i in iters:
			var s: Array = sets[i % count] if cycle else sets[0]
			var t0 := Time.get_ticks_usec()
			_apply_hud(s)
			samples.append(float(Time.get_ticks_usec() - t0))
		batch_medians.append(_median(samples.slice(start)))
	return _summarize(samples, batch_medians)


func _time_wall(pairs: Array, cycle: bool) -> Dictionary:
	var count := pairs.size()
	for i in 60:
		var warm: Array = pairs[i % count] if cycle else pairs[0]
		wall.hide_obstructions(warm[0], warm[1])
	var samples := PackedFloat64Array()
	var batch_medians: Array[float] = []
	for b in batches:
		var start := samples.size()
		for i in iters:
			var p: Array = pairs[i % count] if cycle else pairs[0]
			var t0 := Time.get_ticks_usec()
			wall.hide_obstructions(p[0], p[1])
			samples.append(float(Time.get_ticks_usec() - t0))
		batch_medians.append(_median(samples.slice(start)))
	return _summarize(samples, batch_medians)


func _median(values: PackedFloat64Array) -> float:
	var sorted := values.duplicate()
	sorted.sort()
	return sorted[sorted.size() / 2]


func _summarize(samples: PackedFloat64Array, batch_medians: Array[float]) -> Dictionary:
	var sorted := samples.duplicate()
	sorted.sort()
	var n := sorted.size()
	var total := 0.0
	for v in sorted:
		total += v
	return {
		"calls": n,
		"p50_us": sorted[n / 2],
		"p95_us": sorted[mini(n - 1, int(n * 0.95))],
		"mean_us": total / float(n),
		"batch_p50_min_us": batch_medians.min(),
		"batch_p50_max_us": batch_medians.max(),
	}


# ---------------------------------------------------------------- validation

func _expect(ok: bool, label: String) -> void:
	checks += 1
	if ok:
		return
	failures += 1
	if failures <= 20:
		print("[CHECK] FAIL ", label)


func _validate_hud() -> void:
	var fixed: Array = _hud_fixed()[0]
	var dynamic := _hud_dynamic()
	_apply_hud(fixed)
	_check_hud(fixed, "hud-first")
	_apply_hud(fixed)
	_check_hud(fixed, "hud-repeat")
	for s in dynamic:
		_apply_hud(s)
		_check_hud(s, "hud-cycle")
	_apply_hud(fixed)
	_check_hud(fixed, "hud-back-to-fixed")
	for s in dynamic:
		_apply_hud(s)
		_check_hud(s, "hud-cycle-again")


func _check_hud(s: Array, label: String) -> void:
	var title: String = s[0]
	var hp: float = s[1]
	var maximum: float = s[2]
	var remaining: int = s[3]
	var bricks: int = s[4]
	var traps: int = s[5]
	var share: float = s[6]
	var has_damage: bool = s[7]
	var title_label := hud.get("_title") as Label
	var gate_bar := hud.get("_gate") as ProgressBar
	var gate_label := hud.get("_gate_hp") as Label
	var res_label := hud.get("_resources") as Label
	var share_label := hud.get("_share") as Label
	if title_label == null or gate_bar == null or gate_label == null \
			or res_label == null or share_label == null:
		_expect(false, label + " hud-widgets-missing")
		return
	var gate_text := "%d / %d" % [ceili(hp), int(maximum)]
	var res_text := "剩余敌军  %d     储备砖  %d     陷阱  %d" % [remaining, bricks, traps]
	var share_text := "砖伤占比  %.1f%%" % share if has_damage else "砖伤占比  —"
	var share_color := LOW_SHARE if has_damage and share < 60.0 else GOLD
	_expect(title_label.text == title, label + " title")
	_expect(gate_label.text == gate_text, label + " gate_hp")
	_expect(res_label.text == res_text, label + " resources")
	_expect(share_label.text == share_text, label + " share")
	_expect(share_label.get_theme_color("font_color").is_equal_approx(share_color), label + " share_color")
	_expect(absf(gate_bar.max_value - maximum) < 0.01, label + " gate_max")
	_expect(absf(gate_bar.value - hp) < 0.01, label + " gate_value")


func _validate_wall(pairs: Array) -> void:
	for i in pairs.size():
		var p: Array = pairs[i]
		wall.hide_obstructions(p[0], p[1])
		_check_wall(p[0], p[1], "wall-pair%d" % i)
	var cam: Vector3 = pairs[0][0]
	var focus: Vector3 = pairs[0][1]
	wall.hide_obstructions(cam, focus)
	_check_wall(cam, focus, "wall-repeat")
	for i in pairs.size():
		var p: Array = pairs[i]
		wall.hide_obstructions(p[0], p[1])
		_check_wall(p[0], p[1], "wall-replay%d" % i)
	_check_mutations(pairs)


func _check_wall(cam: Vector3, focus: Vector3, label: String) -> void:
	var bays: Array = wall.get("_bays")
	var frame := wall.get("_frame") as Node3D
	if bays.is_empty() or frame == null:
		_expect(false, label + " wall-state-missing")
		return
	var wall_z := WallContract.WALL_Z
	var highlighted: int = wall.get("_highlighted")
	var expect_frame: bool = wall.can_collapse_lane(highlighted) and cam.z > wall_z
	var total := 0
	var hidden := 0
	for bay in bays:
		var intact: Array = bay.get("intact")
		for brick in intact:
			var node := brick as Node3D
			var p := node.global_position
			var expect_visible := p.distance_squared_to(Geometry3D.get_closest_point_to_segment(p, cam, focus)) > 1.4
			total += 1
			if not node.visible:
				hidden += 1
			checks += 1
			if node.visible != expect_visible:
				failures += 1
				if failures <= 20:
					print("[CHECK] FAIL ", label, " brick ", node.name,
							" visible=", node.visible, " expected=", expect_visible)
	_expect(frame.visible == expect_frame, label + " frame")
	print("[CHECK] ", label, " bricks=", total, " hidden=", hidden, " frame=", frame.visible)


func _check_mutations(pairs: Array) -> void:
	var cam: Vector3 = pairs[0][0]
	var focus: Vector3 = pairs[0][1]
	var deck_cam: Vector3 = pairs[1][0]
	var deck_focus: Vector3 = pairs[1][1]
	var bays: Array = wall.get("_bays")
	var mid: Vector3 = bays[mini(1, bays.size() - 1)].get("origin")
	wall.set_highlighted_lane(0)
	wall.hide_obstructions(cam, focus)
	_check_wall(cam, focus, "mut-highlight-0")
	wall.set_highlighted_lane(2)
	wall.hide_obstructions(cam, focus)
	_check_wall(cam, focus, "mut-highlight-2")
	wall.rebuild_all_free()
	wall.hide_obstructions(cam, focus)
	_check_wall(cam, focus, "mut-rebuild")
	var counts: Array[int] = [18, 26, 9]
	wall.restore_counts(counts)
	wall.hide_obstructions(cam, focus)
	_check_wall(cam, focus, "mut-restore-counts")
	if wall.can_collapse_lane(1):
		wall.hurl_single_brick(mid + Vector3(0.0, 1.2, 1.6), mid + Vector3(0.0, -3.6, -8.0), 1)
		wall.hide_obstructions(cam, focus)
		_check_wall(cam, focus, "mut-take-brick")
	wall.hide_obstructions(deck_cam, deck_focus)
	_check_wall(deck_cam, deck_focus, "mut-deck-side")
	if wall.can_collapse_lane(1):
		wall.trigger_outer_collapse(1)
		wall.hide_obstructions(cam, focus)
		_check_wall(cam, focus, "mut-collapse")
	Engine.time_scale = 1.0


func _report() -> void:
	for key in ["hud_fixed", "hud_dynamic", "wall_fixed", "wall_dynamic"]:
		var r: Dictionary = results[key]
		print("[PERF] ", key, " calls=", int(r["calls"]),
				" p50_us=", snappedf(float(r["p50_us"]), 0.01),
				" p95_us=", snappedf(float(r["p95_us"]), 0.01),
				" mean_us=", snappedf(float(r["mean_us"]), 0.01),
				" batch_p50_us=[", snappedf(float(r["batch_p50_min_us"]), 0.01), ", ",
				snappedf(float(r["batch_p50_max_us"]), 0.01), "]")
	print("[CHECK] checks=", checks, " failures=", failures)
	print("PERF_JSON ", JSON.stringify({"tag": tag, "hud": hud.get_script().resource_path,
			"wall": wall.get_script().resource_path, "results": results,
			"checks": checks, "failures": failures}))
	print("RESULT ", "PASS" if failures == 0 else "FAIL")
	quit(0 if failures == 0 else 1)
