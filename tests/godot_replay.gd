extends SceneTree
## 《拆东墙》确定性三夜回放工具（Godot 4.7，oil 策略）
##
## 用法（引擎由使用者统一运行；去掉 --headless 即有画面关键帧模式，自动识别）：
##   godot --headless --fixed-fps 60 --script <绝对路径>/tests/godot_replay.gd
##
## 环境变量（均为绝对路径）：
##   WALL_TRACE  每物理帧一行状态日志：确定性、可逐行 diff；F= 为全局物理帧号，便于定位首帧
##   WALL_INPUT  输入轨迹文件。不存在 → 按 oil 策略运行并录制；
##               已存在   → 严格按帧回放原始输入，回放中不再由战况决定任何输入
##   WALL_PICS   仅窗口模式：关键帧截图目录（沿用原版 pics 关键帧名），缺省 user://wall_pics
##
## 固定 seed=1229。工具只发送输入并观察状态，不修改游戏与原测试。

const SEED := 1229
const NIGHT_LIMIT := 6000
const BOSS_PICS: Array[int] = [525, 1000, 1525, 1590, 1720, 2000, 2280, 2400, 2785, 2850]
const NIGHT_PICS: Array[int] = [300, 570, 865, 1260, 1520]

var g
var headless := true
var mode := "record"          # record | playback
var frame := 0                # 已完成的物理帧数；输入与截图标记都以它为帧号
var night_t := 0              # 本夜已完成的物理帧数
var in_night := false
var night_seen := 0
var night_start_frame := 0
var ending_printed := false

var trace_file: FileAccess
var trace_path := "-"
var input_file: FileAccess
var input_path := "-"
var play_events: Array = []   # [frame, kind, a, b, c, d]
var play_cursor := 0
var play_pics := {}           # frame -> [name]
var play_end := -1
var rec_viewport := ""
var pending_in: Array[String] = []

var pics_dir := ""
var pics_pending := 0

var shots := 0
var drops := 0
var kills := {}
var dmg0 := 0.0
var bdmg0 := 0.0
var announced := false
var frame_last := 0
var marks := {}
var outcomes: Array[String] = []


func _initialize() -> void:
	begin.call_deferred()


func begin() -> void:
	headless = DisplayServer.get_name() == "headless"
	# 默认关闭渲染循环：只有窗口模式的关键帧截图会临时打开。
	RenderingServer.render_loop_enabled = false
	# The headless display defaults to 64x64. Mouse events are in viewport pixels.
	if headless:
		root.size = Vector2i(1920, 1080)
	seed(SEED)
	if not _open_files():
		quit(2)
		return
	if not headless:
		_setup_pics()
	var scene: PackedScene = load("res://scenes/world/citadel_test_stage.tscn")
	if scene == null:
		print("ERROR 无法加载 res://scenes/world/citadel_test_stage.tscn")
		quit(2)
		return
	g = scene.instantiate()
	root.add_child(g)
	current_scene = g
	if not g.wall_structure.lane_collapsed.is_connected(_on_drop):
		g.wall_structure.lane_collapsed.connect(_on_drop)
	print("REPLAY start mode=%s strategy=oil seed=%d display=%s physics=%d viewport=%dx%d trace=%s input=%s pics=%s" % [
		mode, SEED, DisplayServer.get_name(), Engine.physics_ticks_per_second,
		root.size.x, root.size.y, trace_path, input_path, "off" if headless else pics_dir])
	if mode == "playback":
		await _playback()
	else:
		await ticks(30)
		await _record()
	await _drain_pics()
	_finish()
	quit(0)


# ---------------------------------------------------------------- 文件

func _open_files() -> bool:
	# 先判定输入模式（只读），再依次打开输出文件，避免中途失败留下半截输入轨迹。
	var input_env := OS.get_environment("WALL_INPUT").strip_edges()
	if input_env != "":
		input_path = input_env
		if FileAccess.file_exists(input_env):
			if not _load_input(input_env):
				return false
			mode = "playback"
	var trace_env := OS.get_environment("WALL_TRACE").strip_edges()
	if trace_env != "" and input_env != "" and trace_env.simplify_path().nocasecmp_to(input_env.simplify_path()) == 0:
		push_error("WALL_TRACE and WALL_INPUT must be different files")
		return false
	if trace_env != "":
		trace_file = FileAccess.open(trace_env, FileAccess.WRITE)
		if trace_file == null:
			print("ERROR WALL_TRACE 无法写入: %s (err=%d)" % [trace_env, FileAccess.get_open_error()])
			return false
		trace_path = trace_env
		trace_file.store_line("# wall-trace v1 seed=%d viewport=%dx%d" % [SEED, root.size.x, root.size.y])
		trace_file.store_line("# F n ph t ts gate res traps armed wall(L/C/R 完好砖) debris hits kills dmg bdmg boss(hp:盾:破甲:z:二阶段) sh kd pos aim zoom ord tcd vcd bcd ocd en pend foes(kind:lane:z:hp) in")
	if input_env != "" and mode == "record":
		input_file = FileAccess.open(input_env, FileAccess.WRITE)
		if input_file == null:
			print("ERROR WALL_INPUT 无法写入: %s (err=%d)" % [input_env, FileAccess.get_open_error()])
			return false
		input_file.store_line("# wall-input v1 mode=record seed=%d strategy=oil viewport=%dx%d" % [SEED, root.size.x, root.size.y])
		input_file.store_line("# F <frame> K <key> <0|1> | F <frame> M <x> <y> | F <frame> B <button> <0|1> <x> <y> | # PIC <frame> <name> | END <frame>")
	return true


func _load_input(path: String) -> bool:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		print("ERROR WALL_INPUT 无法读取: %s (err=%d)" % [path, FileAccess.get_open_error()])
		return false
	var last_frame := -1
	while not f.eof_reached():
		var line := f.get_line().strip_edges()
		if line == "":
			continue
		if line.begins_with("#"):
			if line.begins_with("# wall-input") and line.contains("viewport="):
				rec_viewport = line.get_slice("viewport=", 1).get_slice(" ", 0)
			elif line.begins_with("# PIC "):
				var q := line.split(" ", false)
				if q.size() == 4 and q[2].is_valid_int() and q[3].is_valid_identifier():
					var pic_frame := int(q[2])
					if not play_pics.has(pic_frame):
						play_pics[pic_frame] = []
					play_pics[pic_frame].append(q[3])
			continue
		var p := line.split(" ", false)
		if p[0] == "END":
			if p.size() >= 2 and p[1].is_valid_int():
				play_end = int(p[1])
				continue
			print("ERROR WALL_INPUT 无法解析: ", line)
			return false
		var need := 7 if (p.size() >= 3 and p[2] == "B") else 5
		if p[0] != "F" or p.size() < need or not (p[2] in ["K", "M", "B"]) or not p[1].is_valid_int():
			print("ERROR WALL_INPUT 无法解析: ", line)
			return false
		for i in range(3, need):
			if not p[i].is_valid_int():
				print("ERROR WALL_INPUT 无法解析: ", line)
				return false
		var fno := int(p[1])
		if fno < 0 or fno < last_frame:
			print("ERROR WALL_INPUT 未按帧升序: ", line)
			return false
		last_frame = fno
		var ev := [fno, p[2], int(p[3]), int(p[4]), 0, 0]
		if p[2] == "B":
			ev[4] = int(p[5])
			ev[5] = int(p[6])
		play_events.append(ev)
	f.close()
	if play_events.is_empty():
		print("ERROR WALL_INPUT 没有任何输入事件（可能上次运行在首帧前中断，删除该文件即可重新录制）: ", path)
		return false
	if play_end <= last_frame:
		print("ERROR WALL_INPUT missing or invalid END")
		return false
	return true


func _finish() -> void:
	if input_file:
		input_file.store_line("END %d" % frame)
		input_file.close()
		input_file = null
	if trace_file:
		trace_file.close()
		trace_file = null
	var nights := "-" if outcomes.is_empty() else ",".join(PackedStringArray(outcomes))
	print("REPLAY DONE mode=%s frames=%d nights=%s trace=%s input=%s" % [mode, frame, nights, trace_path, input_path])


# ---------------------------------------------------------------- 帧循环

func step() -> void:
	if mode == "playback":
		# 严格按帧回放：只按录制帧号注入原始输入，不读取任何战况。
		if play_pics.has(frame):
			for pic_name in play_pics[frame]:
				capture(pic_name)
		while play_cursor < play_events.size() and play_events[play_cursor][0] <= frame:
			var ev: Array = play_events[play_cursor]
			if ev[0] == frame:
				_emit(ev[1], ev[2], ev[3], ev[4], ev[5])
			play_cursor += 1
	await physics_frame
	frame += 1
	_after_tick()


func ticks(n: int) -> void:
	for j in n:
		await step()


func _after_tick() -> void:
	var phase: int = g.day_night.current_phase
	if in_night:
		night_t += 1
	if phase == 2 and not in_night and g.night != night_seen:
		_night_begin()
	_connect_signals()
	if in_night:
		var ended := true
		if g.defeated:
			_night_end("DEFEATED")
		elif phase != 2:
			_night_end("HELD")
		elif night_t >= NIGHT_LIMIT:
			_night_end("TIMEOUT")
		else:
			ended = false
		if not ended and mode == "record":
			# 关键帧只在录制时由战况触发；回放时关键帧一律来自输入轨迹里的 # PIC 标记。
			if g.shield_shattered and not announced:
				announced = true
				capture("shatter")
			if not headless:
				if g.night == 3 and night_t in BOSS_PICS:
					capture("boss%d" % night_t)
				if night_t in NIGHT_PICS and (g.night == 1 or g.night == 3 or night_t == 865):
					capture("n%d_%d" % [g.night, night_t])
	if phase == 4 and not ending_printed:
		ending_printed = true
		print("END barrier_visible=%s outer_visible=%s frame=%d" % [g.barrier_body.visible, g.outer_boundary_body.visible, frame])
	_trace()


func _connect_signals() -> void:
	# 每夜重建的 wraith_controller 与新刷出的敌人只连一次，避免信号重复连接。
	var w = g.wraith_controller
	if is_instance_valid(w) and not w.throw_released.is_connected(_on_release):
		w.throw_released.connect(_on_release)
	for e in g.enemies:
		if not e.died.is_connected(_on_died):
			e.died.connect(_on_died)


func _on_drop(_lane, _count, _origin) -> void:
	drops += 1


func _on_release(_origin, _target) -> void:
	shots += 1


func _on_died(_enemy, src: String) -> void:
	kills[src] = kills.get(src, 0) + 1


# ---------------------------------------------------------------- 夜次摘要

func _night_begin() -> void:
	in_night = true
	night_t = 0
	night_seen = g.night
	night_start_frame = frame
	shots = 0
	drops = 0
	kills = {}
	dmg0 = g.damage_total
	bdmg0 = g.damage_by_bricks
	announced = false
	frame_last = 0
	marks = {}
	print("NIGHT %d BEGIN frame=%d gate=%.1f reserve=%d traps=%d wall=%d/%d/%d" % [
		g.night, frame, g.gate_hp, g.reserve_bricks, g.trap_charges,
		g.wall_structure.intact_count(0), g.wall_structure.intact_count(1), g.wall_structure.intact_count(2)])


func _night_end(outcome: String) -> void:
	in_night = false
	var label := "守住"
	if outcome == "DEFEATED":
		label = "失守"
	elif outcome == "TIMEOUT":
		label = "超时"
	elif g.night >= 3:
		label = "通关"
	var boss := "-"
	if g.king_defeated:
		boss = "defeated"
	elif is_instance_valid(g.iron_king):
		boss = "%.1f/shield%d" % [g.iron_king.hp, 1 if g.iron_king.shield_active else 0]
	var kill_text := _kill_text()
	print("==== NIGHT %d 结局 ====" % g.night)
	print("  结果: %s (%s)   夜帧: %d (%.2fs)   全局帧: %d → %d" % [label, outcome, night_t, night_t / 60.0, night_start_frame, frame])
	print("  城门: %.1f/500   储备砖: %d   陷阱: %d   外塌命中: %d   剩余敌人: %d (+%d 待出)" % [
		g.gate_hp, g.reserve_bricks, g.trap_charges, g.night_hits, g.enemies.size(), g.pending.size()])
	print("  伤害: %.1f (砖 %.1f)   投砖: %d   外塌: %d   击杀: %s" % [
		g.damage_total - dmg0, g.damage_by_bricks - bdmg0, shots, drops, kill_text])
	print("  Boss: %s" % boss)
	print("NIGHT %d SUMMARY outcome=%s frames=%d seconds=%.2f gate=%.1f reserve=%d traps=%d hits=%d dmg=%.1f brick_dmg=%.1f dmg_total=%.1f shots=%d drops=%d left=%d pending=%d kills=%s boss=%s" % [
		g.night, outcome, night_t, night_t / 60.0, g.gate_hp, g.reserve_bricks, g.trap_charges, g.night_hits,
		g.damage_total - dmg0, g.damage_by_bricks - bdmg0, g.damage_total, shots, drops,
		g.enemies.size(), g.pending.size(), kill_text, boss])
	outcomes.append("%d:%s" % [g.night, outcome])
	if mode == "record":
		capture("finish%d" % g.night)


func _kill_text() -> String:
	var keys := kills.keys()
	keys.sort()
	var parts := PackedStringArray()
	for src in keys:
		parts.append("%s=%d" % [src, kills[src]])
	return "-" if parts.is_empty() else ",".join(parts)


# ---------------------------------------------------------------- 状态日志

func _trace() -> void:
	var inputs := "-" if pending_in.is_empty() else ",".join(PackedStringArray(pending_in))
	pending_in.clear()
	if trace_file == null:
		return
	var boss := "-"
	var king = g.iron_king
	if is_instance_valid(king):
		boss = "%.1f:%d:%.2f:%.2f:%d" % [
			king.hp, 1 if king.shield_active else 0, king.armor_break_timer, king.position.z,
			1 if king.phase_2_triggered else 0]
	var kill_total := 0
	for src in kills:
		kill_total += kills[src]
	var foes := PackedStringArray()
	for e in g.enemies:
		foes.append("%s:%d:%.2f:%.1f" % [e.kind, e.lane, e.position.z, e.hp])
	var active = g.wall_structure.get("_active")
	var debris: int = active.size() if active is Array else -1
	var pos: Vector3 = g.knight_body.position
	var w = g.wraith_controller
	trace_file.store_line("F=%d n=%d ph=%d t=%s ts=%.2f gate=%.1f res=%d traps=%d armed=%d wall=%d/%d/%d debris=%d hits=%d kills=%d dmg=%.1f bdmg=%.1f boss=%s sh=%d kd=%d pos=%.3f,%.3f,%.3f aim=%d zoom=%d ord=%d tcd=%.3f vcd=%.3f bcd=%.2f ocd=%.2f en=%d pend=%d foes=%s in=%s" % [
		frame, g.night, g.day_night.current_phase, str(night_t) if (in_night or g.day_night.current_phase == 2) else "-", Engine.time_scale,
		g.gate_hp, g.reserve_bricks, g.trap_charges, g.armed.size(),
		g.wall_structure.intact_count(0), g.wall_structure.intact_count(1), g.wall_structure.intact_count(2), debris,
		g.night_hits, kill_total, g.damage_total, g.damage_by_bricks, boss,
		1 if g.shield_shattered else 0, 1 if g.king_defeated else 0,
		pos.x, pos.y, pos.z, g.aimed_lane, 1 if g.zoom_far else 0,
		w._order, w.throw_cooldown, w.vortex_cooldown, g.ballista_cd, g.oil_cd,
		g.enemies.size(), g.pending.size(), "-" if foes.is_empty() else "|".join(foes), inputs])


# ---------------------------------------------------------------- 输入

func _emit(kind, a, b, c, d) -> void:
	# K=按键(a=键码, b=按下)  M=鼠标移动(a=x, b=y)  B=鼠标键(a=键, b=按下, c=x, d=y)
	match kind:
		"K":
			var ek := InputEventKey.new()
			ek.keycode = a
			ek.physical_keycode = a
			ek.pressed = b == 1
			Input.parse_input_event(ek)
			pending_in.append("K%d:%d" % [a, b])
		"M":
			var em := InputEventMouseMotion.new()
			em.position = Vector2(a, b)
			root.push_input(em, true)
			pending_in.append("M%d:%d" % [a, b])
		_:
			var eb := InputEventMouseButton.new()
			eb.position = Vector2(c, d)
			eb.button_index = a
			eb.pressed = b == 1
			root.push_input(eb, true)
			pending_in.append("B%d:%d@%d:%d" % [a, b, c, d])
	if input_file:
		if kind == "B":
			input_file.store_line("F %d B %d %d %d %d" % [frame, a, b, c, d])
		else:
			input_file.store_line("F %d %s %d %d" % [frame, kind, a, b])
		input_file.flush()


func key(k, down: bool = true) -> void:
	_emit("K", k, 1 if down else 0, 0, 0)


func tap(k) -> void:
	key(k)
	key(k, false)


func _lane_pixel(lane: int) -> Vector2i:
	var p: Vector2 = g.play_cam.unproject_position(Vector3(WallContract.LANE_X[lane], 5.25, WallContract.WALL_Z))
	return Vector2i(roundi(p.x), roundi(p.y))


func aim(lane: int) -> void:
	var p := _lane_pixel(lane)
	_emit("M", p.x, p.y, 0, 0)


func rmb(lane: int) -> void:
	var p := _lane_pixel(lane)
	_emit("M", p.x, p.y, 0, 0)
	_emit("B", MOUSE_BUTTON_RIGHT, 1, p.x, p.y)
	_emit("B", MOUSE_BUTTON_RIGHT, 0, p.x, p.y)


# ---------------------------------------------------------------- 关键帧截图

func _setup_pics() -> void:
	pics_dir = OS.get_environment("WALL_PICS").strip_edges()
	if pics_dir == "":
		pics_dir = ProjectSettings.globalize_path("user://wall_pics")
	DirAccess.make_dir_recursive_absolute(pics_dir)


func capture(pic_name: String) -> void:
	# 关键帧标记写进输入轨迹，回放时能在同一帧重现；headless 下不渲染。
	if input_file:
		input_file.store_line("# PIC %d %s" % [frame, pic_name])
		input_file.flush()
	if headless:
		return
	# 只临时打开渲染循环并等待绘制，不额外等待物理帧，也不阻塞主回放循环。
	pics_pending += 1
	if pics_pending == 1:
		RenderingServer.render_loop_enabled = true
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	var path := pics_dir.path_join(pic_name + ".jpg")
	var err: int = image.save_jpg(path, 0.94) if image else ERR_CANT_ACQUIRE_RESOURCE
	pics_pending -= 1
	if pics_pending == 0:
		RenderingServer.render_loop_enabled = false
	print("PIC %s frame=%d %s" % [pic_name, frame, path if err == OK else ("FAILED err=%d" % err)])


func _drain_pics() -> void:
	while pics_pending > 0:
		await process_frame


# ---------------------------------------------------------------- 回放 / 录制驱动

func _playback() -> void:
	if rec_viewport != "" and rec_viewport != "%dx%d" % [root.size.x, root.size.y]:
		print("WARN 视口尺寸与录制时不同: 录制 %s，当前 %dx%d，鼠标瞄准可能偏移" % [rec_viewport, root.size.x, root.size.y])
	while frame < play_end:
		await step()


func _record() -> void:
	capture("day")
	for roundno in range(1, 4):
		if g.day_night.current_phase == 3:
			await ticks(190)
		if g.day_night.current_phase != 0:
			break
		await _tour()
		tap(KEY_N)
		await ticks(90)
		if roundno == 1:
			capture("dusk")
		for j in 250:
			if g.day_night.current_phase == 2:
				break
			await step()
		if g.night != roundno or not in_night:
			print("ERROR 第 %d 夜未按预期开始 (night=%d phase=%d frame=%d)" % [roundno, g.night, g.day_night.current_phase, frame])
			break
		while in_night:
			_control(night_t)
			await step()
		if g.defeated or night_t >= NIGHT_LIMIT:
			break
	if g.day_night.current_phase == 4:
		await ticks(45)
		capture("finale")
		await ticks(10)
	await ticks(3)


func walk(k, n: int, tag: String) -> void:
	key(k)
	await ticks(n)
	key(k, false)
	await ticks(3)
	print("OBS %s pos=%s prompt=%s frame=%d" % [tag, g.knight_body.position, g._prompt(g._closest_prop()), frame])
	capture(tag)


func _tour() -> void:
	await walk(KEY_S, 77, "yard")
	if g.night > 0:
		await walk(KEY_A, 43, "center")
	await walk(KEY_S, 137, "rear")
	await walk(KEY_A, 215, "outer")
	await walk(KEY_W, 210, "west")
	tap(KEY_E)
	await ticks(8)
	await walk(KEY_W, 184, "trail")
	await walk(KEY_D, 142, "trap")
	tap(KEY_E)
	await ticks(8)
	await walk(KEY_D, 72, "oil")
	tap(KEY_E)
	await ticks(8)
	await walk(KEY_D, 73, "rune")
	tap(KEY_E)
	await ticks(8)
	if g.night == 2:
		await walk(KEY_D, 142, "east")
		await walk(KEY_S, 230, "up")
		await walk(KEY_D, 152, "second")
		tap(KEY_E)
		await ticks(10)
	print("OBS ready pos=%s armed=%d reserve=%d traps=%d frame=%d" % [
		g.knight_body.position, g.armed.size(), g.reserve_bricks, g.trap_charges, frame])


func _control(t: int) -> void:
	# oil 策略：优先处理威胁最高的一路，第三夜兼顾东侧与沸油。
	if t == 0:
		if not g.zoom_far:
			tap(KEY_C)
		key(KEY_D)
	if t == 43:
		key(KEY_D, false)
	if g.night == 3:
		if t == 1620:
			key(KEY_A)
		if t == 1710:
			key(KEY_A, false)
		if t == 1830:
			tap(KEY_E)
		if t == 1860:
			key(KEY_D)
		if t == 1950:
			key(KEY_D, false)
		if t == 1626:
			aim(2)
			tap(KEY_Q)
	if t < 60 or t % 6 != 0 or g.enemies.is_empty():
		return
	var values := [0.0, 0.0, 0.0]
	var lead := [-100.0, -100.0, -100.0]
	var danger := [0.0, 0.0, 0.0]
	for e in g.enemies:
		var l: int = e.lane
		values[l] += minf(e.hp, 110.0)
		lead[l] = maxf(lead[l], e.position.z)
		danger[l] += e.attack_damage / (1.0 + maxf(0.0, 3.8 - e.position.z) / e.speed)
	if t >= 375 and g.ballista_cd <= 0.0 and g._closest_prop() and g.knight_body.position.x > 3.0:
		var bolt_lane: int = values.find(values.max())
		if g.iron_king and (g.iron_king.shield_active or g.iron_king.position.z >= -10.0):
			bolt_lane = 1
		aim(bolt_lane)
		tap(KEY_E)
	if g.wraith_controller._order != 0 or t - frame_last < 22:
		return
	var lane: int = danger.find(danger.max())
	if g.iron_king and g.iron_king.position.z >= -12.0:
		lane = 1
	if g.night == 3 and t >= 1750 and t < 2130 and values[2] > 0.0:
		lane = 2
	aim(lane)
	if g.aimed_lane != lane:
		print("WARN 瞄准未生效 lane=%d aimed=%d frame=%d" % [lane, g.aimed_lane, frame])
	if lead[lane] >= -6.5 and lead[lane] < 1.5 and g.wraith_controller.vortex_cooldown <= 0.0:
		tap(KEY_Q)
	if g.wall_structure.intact_count(lane) == 0 and g.reserve_bricks > 0:
		tap(KEY_R)
	if lead[lane] >= -1.8 and t - marks.get(lane, -100) > 115 and (g.wall_structure.intact_count(lane) > 0 or g.reserve_bricks > 0):
		tap(KEY_F)
		marks[lane] = t
	else:
		rmb(lane)
	frame_last = t
