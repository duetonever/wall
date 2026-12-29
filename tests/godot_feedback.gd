extends SceneTree
var g

func _initialize():
    begin.call_deferred()

func begin():
    seed(1229)
    g = load("res://scenes/world/citadel_test_stage.tscn").instantiate()
    root.add_child(g)
    current_scene = g
    await ticks(30)
    await play()
    await ticks(3)
    quit(failed)

func ticks(n):
    for j in n:
        await physics_frame

func key(k, down=true):
    var e=InputEventKey.new()
    e.keycode=k
    e.physical_keycode=k
    e.pressed=down
    Input.parse_input_event(e)

func tap(k):
    key(k)
    key(k,false)

func aim(lane):
    var e=InputEventMouseMotion.new()
    e.position=g.play_cam.unproject_position(Vector3(WallContract.LANE_X[lane],5.25,WallContract.WALL_Z))
    root.push_input(e,true)

func rmb(lane):
    aim(lane)
    for pressed in [true,false]:
        var e=InputEventMouseButton.new()
        e.position=g.play_cam.unproject_position(Vector3(WallContract.LANE_X[lane],5.25,WallContract.WALL_Z))
        e.button_index=MOUSE_BUTTON_RIGHT
        e.pressed=pressed
        root.push_input(e,true)

# Run with --headless --fixed-fps 60. Only send input and observe game state.
var failed = 0
var batch_size = -1
var shots = 0
func expect(value, label):
    print("PASS " if value else "FAIL ", label)
    if not value:
        failed += 1

func play():
    g.wall_structure.lane_collapsed.connect(func(_lane,n,_pos): batch_size = n)
    g.wraith_controller.throw_released.connect(func(_o,_p): shots += 1)
    rmb(0)
    await ticks(6)
    tap(KEY_F)
    await ticks(2)
    expect("未接令" in g.hud._message.text and "秒" in g.hud._message.text, "busy feedback")
    aim(2)
    await ticks(42)
    expect(g.wall_structure.intact_count(0)==25 and g.wall_structure.intact_count(2)==26,"release locked to original lane")
    for i in 9:
        rmb(0)
        rmb(0)
        await ticks(45)
    expect(shots==10 and g.wall_structure.intact_count(0)==16 and g.reserve_bricks==28,"10 throws with duplicates")
    tap(KEY_F)
    await ticks(105)
    expect(batch_size==16 and g.wall_structure.intact_count(0)==0,"partial collapse")
    rmb(0)
    await ticks(45)
    expect(shots==10,"empty bay rejects throw")
    aim(0)
    tap(KEY_G)
    await ticks(45)
    expect(g.wraith_controller.guard_lane==0 and g.wraith_controller.minion.position.x < -4,"empty bay guard")
    rmb(1)
    await ticks(5)
    tap(KEY_H)
    await ticks(55)
    expect(g.wraith_controller.guard_lane==-1 and g.wall_structure.intact_count(1)==26 and shots==10,"recall cancels windup")
    aim(0)
    tap(KEY_R)
    await ticks(5)
    expect(g.reserve_bricks==21 and g.wall_structure.intact_count(0)==26,"repair costs 7")
    rmb(1)
    await ticks(45)
    tap(KEY_N)
    await ticks(275)
    var w=g.wraith_controller
    var warned=false
    for i in 720:
        if g.gate_hp==500 and w.warning_lane>=0:warned=true
        await physics_frame
    expect(warned and w.intercepts>0 and g.wall_structure.total_intact_bricks()==77 and g.reserve_bricks==21 and w.vortex_cooldown==0,"warning and non-spending pin")
    for i in 1600:
        if g.defeated:break
        await physics_frame
    expect(g.defeated,"unattended defeat")
    tap(KEY_ENTER)
    await ticks(5)
    expect(not g.defeated and g.gate_hp==500 and g.wall_structure.intact_count(1)==25 and g.reserve_bricks==21,"retry restores actual loadout")
    key(KEY_D)
    key(KEY_SHIFT)
    await ticks(2)
    print("DASH ",g.knight_body.velocity)
    expect(g.knight_body.velocity.x>14,"immediate dodge")
    key(KEY_SHIFT,false)
    key(KEY_D,false)
    print("FAILURES ",failed)
