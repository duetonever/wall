extends CanvasLayer

const GOLD := Color("f2d393")
const IVORY := Color("eee9dd")
const ICE := Color("8fe4ed")
const IRON := Color("59626d")
const BRASS := Color("a68955")
const LANES: Array[String] = ["左路", "中路", "右路"]

var _feedback: Label
var _title: Label
var _gate: ProgressBar
var _gate_hp: Label
var _resources: Label
var _share: Label
var _boss_panel: PanelContainer
var _boss: ProgressBar
var _boss_hp: Label
var _badge: Label
var _orders: Label
var _lane: Label
var _spell: Label
var _prompt: Label
var _hotbar: PanelContainer
var _notice: PanelContainer
var _message: Label
var _remaining := 0.0
var _queued := ""
var _queued_duration := 0.0
var _lost := false
# Last update_status inputs, so an unchanged frame re-formats nothing.
var _status_primed := false
var _status_title := ""
var _status_hp := 0.0
var _status_maximum := 0.0
var _status_remaining := 0
var _status_bricks := 0
var _status_traps := 0
var _status_share := 0.0
var _status_has_damage := false


func _ready() -> void:
	layer = 10
	var root := Control.new()
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var font := SystemFont.new()
	font.font_names = PackedStringArray(["Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC"])
	root.theme = Theme.new()
	root.theme.default_font = font

	var top := _stack(root, Control.PRESET_CENTER_TOP, 16)
	var status := _panel(top, BRASS)
	status.custom_minimum_size.x = 610.0
	var header := _column(status)
	_title = _label(header, 22, GOLD)
	var gate_row := _row(header)
	_label(gate_row, 16, IVORY, "城门")
	_gate = _meter(gate_row, Color("d4a856"))
	_gate_hp = _label(gate_row, 16, GOLD)
	var stats := _row(header)
	_resources = _label(stats, 16, IVORY)
	_share = _label(stats, 16, GOLD)
	_feedback = _label(header, 17, ICE)

	_boss_panel = _panel(top, Color("a46749"))
	var boss_box := _column(_boss_panel)
	var identity := _row(boss_box)
	_label(identity, 18, GOLD, "铁冠王 · 攻城霸主")
	_badge = _label(identity, 16, IVORY)
	_badge.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_boss_hp = _label(identity, 16, IVORY)
	_boss = _meter(boss_box, Color("b43341"))
	_boss_panel.hide()

	var bottom := _stack(root, Control.PRESET_CENTER_BOTTOM, -20)
	_prompt = _label(bottom, 19, GOLD)
	_prompt.hide()
	_hotbar = _panel(bottom, IRON)
	var actions := _column(_hotbar)
	_orders = _label(actions, 17, ICE)
	_lane = _label(actions, 18, GOLD)
	var keys := _row(actions)
	_label(keys, 17, IVORY, "[左键/F] 撬塌")
	_label(keys, 17, IVORY, "[右键] 取墙砖 ×1")
	_spell = _label(keys, 17, ICE)
	_label(keys, 17, IVORY, "[R] 修砌")
	_label(keys, 17, IVORY, "[E] 交互/布防")
	_label(keys, 17, IVORY, "[C] 远近")
	_label(keys, 17, IVORY, "[N] 迎战入夜")

	_label(actions, 16, ICE, "按住中键环视并锁路    [X] 回正    WASD 随镜头移动    Shift 闪避")
	_notice = _panel(_stack(root, Control.PRESET_CENTER, -48), BRASS)
	_message = _label(_notice, 23, GOLD)
	_notice.hide()


func _stack(root: Control, preset: Control.LayoutPreset, shift: int) -> VBoxContainer:
	var box := _column(root)
	box.add_theme_constant_override("separation", 8)
	box.set_anchors_and_offsets_preset(preset)
	box.grow_horizontal = Control.GROW_DIRECTION_BOTH
	box.grow_vertical = Control.GROW_DIRECTION_BOTH
	if preset == Control.PRESET_CENTER_TOP:
		box.grow_vertical = Control.GROW_DIRECTION_END
	elif preset == Control.PRESET_CENTER_BOTTOM:
		box.grow_vertical = Control.GROW_DIRECTION_BEGIN
	box.offset_top = shift
	box.offset_bottom = shift
	return box


func _column(parent: Control) -> VBoxContainer:
	var box := VBoxContainer.new()
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_theme_constant_override("separation", 4)
	parent.add_child(box)
	return box


func _row(parent: Control) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.alignment = BoxContainer.ALIGNMENT_CENTER
	row.add_theme_constant_override("separation", 19)
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(row)
	return row


func _style(fill: Color, rim: Color) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = fill
	style.border_color = rim
	style.set_border_width_all(1)
	style.set_corner_radius_all(3)
	return style


func _panel(parent: Control, rim: Color) -> PanelContainer:
	var panel := PanelContainer.new()
	var style := _style(Color("101720e8"), rim)
	style.content_margin_left = 20.0
	style.content_margin_right = 20.0
	style.content_margin_top = 8.0
	style.content_margin_bottom = 8.0
	style.shadow_color = Color("00000066")
	style.shadow_size = 5
	panel.add_theme_stylebox_override("panel", style)
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(panel)
	return panel


func _label(parent: Control, pixels: int, tint: Color, caption: String = "") -> Label:
	var label := Label.new()
	label.text = caption
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.add_theme_font_size_override("font_size", pixels)
	label.add_theme_color_override("font_color", tint)
	label.add_theme_color_override("font_outline_color", Color("060910"))
	label.add_theme_constant_override("outline_size", 3)
	parent.add_child(label)
	return label


func _meter(parent: Control, tint: Color) -> ProgressBar:
	var bar := ProgressBar.new()
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bar.show_percentage = false
	bar.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bar.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	bar.custom_minimum_size.y = 12.0
	bar.add_theme_stylebox_override("background", _style(Color("070b10"), IRON))
	bar.add_theme_stylebox_override("fill", _style(tint, BRASS))
	parent.add_child(bar)
	return bar


func update_status(title: String, hp: float, maximum: float, remaining: int, bricks: int,
		traps: int, share: float, has_damage: bool) -> void:
	# Nothing changed since the last call: every text and override would be
	# rewritten identically, so skip the formatting and the theme override.
	if _status_primed and title == _status_title and is_same(hp, _status_hp) \
			and is_same(maximum, _status_maximum) and remaining == _status_remaining \
			and bricks == _status_bricks and traps == _status_traps \
			and is_same(share, _status_share) and has_damage == _status_has_damage:
		return
	_status_primed = true
	_status_title = title
	_status_hp = hp
	_status_maximum = maximum
	_status_remaining = remaining
	_status_bricks = bricks
	_status_traps = traps
	_status_share = share
	_status_has_damage = has_damage
	_title.text = title
	_gate.max_value = maximum
	_gate.value = hp
	_gate_hp.text = "%d / %d" % [ceili(hp), int(maximum)]
	_resources.text = "剩余敌军  %d     储备砖  %d     陷阱  %d" % [remaining, bricks, traps]
	_share.text = "砖伤占比  %.1f%%" % share if has_damage else "砖伤占比  —"
	_share.add_theme_color_override("font_color", Color("ff987e") if has_damage and share < 60.0 else GOLD)


func update_boss(king: EnemyAgent) -> void:
	_boss_panel.visible = is_instance_valid(king) and king.hp > 0.0
	if not _boss_panel.visible:
		return
	_boss.max_value = king.max_hp
	_boss.value = king.hp
	_boss_hp.text = "%d / %d" % [ceili(king.hp), int(king.max_hp)]
	var status := "[外塌命中即破盾，或累计原始伤害 %d / %d]" % [int(king.shield_stress), int(EnemyAgent.SHIELD_LIMIT)] if king.shield_active else "[重盾已碎]"
	if king.armor_break_timer > 0.0:
		status = "[破甲易伤 1.6x!  %ds]" % ceili(king.armor_break_timer)
	if king.phase_2_triggered:
		status = "[二阶段狂暴] " + status
	_badge.text = status
	_badge.add_theme_color_override("font_color", GOLD if king.shield_active else Color("ff9982"))


func update_feedback(caption: String, defeated: bool) -> void:
	_feedback.visible = not caption.is_empty()
	_feedback.text = caption
	if defeated:
		_feedback.add_theme_color_override("font_color", GOLD)
	else:
		_feedback.add_theme_color_override("font_color", ICE)


func update_orders(w: WraithController, observing: bool, combat: bool) -> void:
	if observing:
		_orders.text = "环视中 · 已锁路，松开中键后移动鼠标重新瞄准"
		return
	var status := "随行" if w.guard_lane < 0 else "驻守" + LANES[w.guard_lane]
	if w.busy_seconds() > 0:
		var action := "投砖" + LANES[w.throw_lane] if w._order == w.Order.THROW else "撬墙" + LANES[w._pry_lane]
		status += "  ·  青魂%s %.1f 秒" % [action, w.busy_seconds()]
	elif combat and w.pin_mark.visible:
		status += "  ·  青魂牵制中"
	if combat and w.warning_lane >= 0:
		status += "     预警 · %s逼近城门" % LANES[w.warning_lane]
	if combat and w.cluster_lane >= 0:
		status += "     法师标记 %s聚集 ×%d" % [LANES[w.cluster_lane], w.cluster_size]
	_orders.text = "[G] 驻守   [H] 召回    ·    " + status if w.support_enabled else status


func update_actions(lane: int, intact: int, threat: String, cooldown: float,
		prompt: String, defeated: bool) -> void:
	if _lost != defeated:
		_lost = defeated
		clear_toast()
		_hotbar.visible = not defeated
		if defeated:
			_message.text = "城门失守    ◆    按 Enter / R 重战本夜"
			_notice.show()
	_prompt.visible = not defeated and not prompt.is_empty()
	_prompt.text = prompt
	_lane.text = "◆  %s    城垛 %d / 26" % [LANES[lane], intact]
	if intact == 0:
		_lane.text += "    无砖 · 可用弩机"
	elif "--free-throw" not in OS.get_cmdline_user_args():
		_lane.text += "    投后剩 %d 块" % (intact - 1)
	if not threat.is_empty():
		_lane.text += "    ·    " + threat
	_spell.text = "[Q] 冰霜聚怪" + (" (%ds)" % ceili(cooldown) if cooldown > 0.0 else "")


func toast(message: String, duration: float = 2.4, queue_after: bool = false) -> void:
	if queue_after and _remaining > 0.0:
		_queued = message
		_queued_duration = duration
		return
	_message.text = message
	_remaining = duration
	_notice.show()


func clear_toast() -> void:
	_queued = ""
	_remaining = 0.0
	_notice.hide()


func _process(delta: float) -> void:
	if _remaining <= 0.0:
		return
	_remaining -= delta
	if _remaining <= 0.0:
		if _queued.is_empty():
			_notice.hide()
		else:
			toast(_queued, _queued_duration)
			_queued = ""
