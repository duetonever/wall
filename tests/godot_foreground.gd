extends SceneTree

# Use the same PackedScenes as the stage. This also works on dummy display CI.
# Godot imports the glTF loop marker Pry_Loop as Pry, used by WraithController.
const RAIDER := ["Idle_Combat", "Walk", "Running_A", "Attack_Swing", "Hit_A", "Die"]
const CLIPS := {
	"enemy_iron_king": ["Idle_Combat", "Walk", "Running_A", "Attack_Slam", "Hit_A", "Die"],
	"enemy_sapper": RAIDER,
	"enemy_shield_guard": RAIDER,
	"enemy_skull_runner": RAIDER,
	"knight_warden": ["Idle", "Walk", "Running_A", "Dodge", "Command_Mark", "Cheer"],
	"wraith_minion": ["Idle_Combat", "Running_A", "Pry", "Throw_Brick", "Hit_A"],
	"wraith_necromancer": ["Idle_Combat", "Running_A", "Cast_Spell", "Hit_A"],
}

var failed := false


func _initialize() -> void:
	run.call_deferred()


func check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		push_error(label)


func run() -> void:
	for id in CLIPS:
		var family := "enemies" if id.begins_with("enemy_") else "characters"
		var actor := (load("res://assets/%s/%s.glb" % [family, id]) as PackedScene).instantiate()
		root.add_child(actor)
		var skeleton := actor.find_children("*", "Skeleton3D", true, false)[0] as Skeleton3D
		var player := actor.find_children("*", "AnimationPlayer", true, false)[0] as AnimationPlayer
		var model: MeshInstance3D
		for part in actor.find_children("*", "MeshInstance3D", true, false):
			if part.skin:
				model = part
		if not model:
			check(false, id + " no skinned mesh")
			actor.free()
			continue
		check(skeleton.get_bone_count() == 23 and model.skin != null, id + " rig")
		check(model.mesh.get_surface_count() == 1, id + " surface")
		var mat := model.mesh.surface_get_material(0) as BaseMaterial3D
		check(mat.albedo_texture != null and mat.normal_enabled and (id == "enemy_shield_guard" or mat.emission_enabled), id + " PBR")
		if id == "enemy_iron_king":
			var shield := actor.find_child("BossShield", true, false) as MeshInstance3D
			check(shield != null and shield.skin == null and shield.get_parent() is BoneAttachment3D, "BossShield attachment")
			if shield:
				check(shield.mesh.surface_get_material(0) == mat, "Shared king atlas")
				check(shield.get_aabb().size.y > 1.0 and absf(shield.get_aabb().get_center().x) < 0.15, "Shield origin")
		print(id, " imports ", player.get_animation_list())
		for clip in CLIPS[id]:
			check(player.has_animation(clip), id + " missing " + clip)
			player.play(clip)
			player.advance(player.current_animation_length * 0.45)
			for bone in skeleton.get_bone_count():
				check(skeleton.get_bone_global_pose(bone).is_finite(), id + " pose " + clip)
		print(id, " sampled ", CLIPS[id].size(), " animations with ", skeleton.get_bone_count(), " bones")
		actor.free()
	var props := {
		"castle_ballista_turret": ["YawPivot", "PitchPivot", "BoltNode"],
		"castle_oil_cauldron": ["CauldronPivot"],
		"wraith_summon_brazier": [],
	}
	for id in props:
		var prop := (load("res://assets/props/%s.glb" % id) as PackedScene).instantiate()
		root.add_child(prop)
		var parent := prop
		for pivot in props[id]:
			var part := parent.find_child(pivot, true, false)
			check(part is MeshInstance3D, id + " missing " + pivot)
			if part == null:
				break
			parent = part
		var meshes := prop.find_children("*", "MeshInstance3D", true, false)
		if prop is MeshInstance3D:
			meshes.append(prop)
		check(meshes.size() == props[id].size()+1, id + " mesh count")
		for node in meshes:
			var model := node as MeshInstance3D
			check(model.mesh.get_surface_count() == 1, id + " surface")
			var mat := model.mesh.surface_get_material(0) as BaseMaterial3D
			check(mat.albedo_texture != null and mat.normal_enabled, id + " PBR")
		print(id, " checked ", meshes.size(), " meshes and ", props[id].size(), " pivots")
		prop.free()
	quit(1 if failed else 0)
