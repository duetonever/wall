extends SceneTree
## Run the exported game at --fixed-fps 60 --disable-vsync. Measure wall time,
## never the simulated delta. Set WALL_PICS to an existing directory for PNGs.
var game
var pics := OS.get_environment("WALL_PICS")
var peak_vram := 0

func _initialize():
	run.call_deferred()

func frames(count: int):
	for i in count:
		await process_frame

func sample(label: String):
	await frames(60)
	var times: Array[int] = []
	var last := Time.get_ticks_usec()
	for i in 240:
		await process_frame
		var now := Time.get_ticks_usec()
		times.append(now - last)
		last = now
		peak_vram = maxi(peak_vram, int(Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED)))
	var primitives := Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)
	print("TIMES ", label, " ", JSON.stringify(times))
	times.sort()
	print("FRAME ", label, " mean_us=", times.reduce(func(a,b): return a+b)/240.0,
		" p50_us=", times[119], " p95_us=", times[227], " p99_us=", times[237],
		" primitives=", int(primitives), " vram=", peak_vram)

func picture(label: String):
	await frames(8)
	await RenderingServer.frame_post_draw
	if not pics.is_empty():
		var img := root.get_texture().get_image()
		if img.save_png(pics.path_join(label + ".png")) != OK:
			push_error("Capture failed")
			quit(1)

func run():
	seed(1229)
	var start := Time.get_ticks_usec()
	game = load("res://scenes/world/citadel_test_stage.tscn").instantiate()
	var loaded := Time.get_ticks_usec()
	root.add_child(game)
	current_scene = game
	var ready := Time.get_ticks_usec()
	var last := ready
	var worst := 0
	for i in 30:
		await process_frame
		var now := Time.get_ticks_usec()
		worst = maxi(worst, now - last)
		last = now
	print("BOOT load_us=", loaded-start, " ready_us=", ready-start, " worst30_us=", worst,
		" size=", root.size, " nature=", game.nature_root.get_child_count())
	if root.size != Vector2i(1920,1080) or game.nature_root.get_child_count() != 93:
		quit(1)
		return
	await sample("day")
	await picture("day")
	game.qa_cam.current = true
	var fir = game.nature_root.get_child(0)
	game.qa_cam.look_at_from_position(fir.position + Vector3(3,4,10), fir.position + Vector3.UP*3)
	await picture("near")
	game.qa_cam.look_at_from_position(Vector3(0,24,17), Vector3(0,0,-20))
	await picture("far")
	game.play_cam.current = true
	game._request_dusk()
	await frames(80)
	await picture("dusk")
	for i in 300:
		if game.night == 1: break
		await process_frame
	if game.night != 1:
		quit(1)
		return
	await sample("night")
	await picture("night")
	quit()
