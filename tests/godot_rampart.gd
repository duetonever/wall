extends SceneTree

var failed := false


func _initialize() -> void:
	run.call_deferred()


func check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		push_error(label)


func run() -> void:
	var stage = preload("res://scenes/world/citadel_test_stage.tscn").instantiate()
	root.add_child(stage)
	await physics_frame
	var castle := stage.get_node("CitadelFortress") as Node3D
	var valley := stage.get_node("SiegeValley") as Node3D
	check(stage.sockets.size() == 50, "World socket count")
	check(stage.brazier_lights.size() == 6, "Wall lights")
	for region in [castle, valley]:
		check(region.find_children("*", "StaticBody3D", true, false).size() > 0, "Collision import")
	var kit := {}
	var decks := 0
	var override_count := 0
	for child in castle.find_children("*", "MeshInstance3D", true, false):
		var mi := child as MeshInstance3D
		for i in mi.mesh.get_surface_count():
			var mat := mi.mesh.surface_get_material(i) as BaseMaterial3D
			if not mat:
				continue
			if mat.resource_name == "CitadelKit":
				kit[mi.name] = true
				check(mat.albedo_texture != null and mat.normal_enabled and mat.emission_enabled, str(mi.name))
			if mat.resource_name == "Setts":
				decks += 1
				check(mat.normal_enabled and mat.albedo_texture != null, "Embedded paving")
				var override_mat := mi.get_surface_override_material(i) as ShaderMaterial
				if override_mat:
					override_count += 1
					check(is_equal_approx(override_mat.get_shader_parameter("uv_scale"), 0.44), "Paving scale")
					var tex := override_mat.get_shader_parameter("albedo_tex") as Texture2D
					check(tex != null and "cobblestone_02" in tex.resource_path, "Paving source")
				for n in mi.mesh.surface_get_arrays(i)[Mesh.ARRAY_NORMAL]:
					check(n.y > 0.999, "Paving on a vertical face")
	for part in ["Quoin","Cap","Crown","Portal","Doors","Banner","Sconce"]:
		check(kit.has("Rampart_" + part), part)
	check(decks == 5, "Deck surface count")
	var wards := valley.find_children("Menhir_*", "MeshInstance3D", true, false)
	var colors := {}
	check(wards.size() == 18, "Barrier count")
	for child in wards:
		var mi := child as MeshInstance3D
		var socket := stage.sockets["Socket_" + str(mi.name).trim_prefix("Menhir_")] as Node3D
		check(mi.global_position.is_equal_approx(socket.global_position), str(mi.name))
		var mat := mi.mesh.surface_get_material(0) as BaseMaterial3D
		check(mat.emission_enabled and mat.normal_enabled and mat.albedo_texture != null, str(mi.name))
		colors[mat.resource_name] = true
	check(colors.size() == 3, "Runic tints")
	var walls := 0
	for lane in 3:
		walls += stage.wall_structure.intact_count(lane)
	check(walls == 78, "Playable masonry")
	print("Paving overrides ", override_count, " Rampart ", kit, " decks ", decks, " wards ", wards.size(), " tints ", colors,
			" sockets ", stage.sockets.size(), " bricks ", walls)
	stage.queue_free()
	await process_frame
	await process_frame
	quit(1 if failed else 0)
