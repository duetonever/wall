shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

// Photogrammetry realistic castle & destructible brick masonry shader.
// Blends real 2K stone PBR with macro dirt/variation, upward-facing crevice moss,
// and base dampness so fortress walls and destructible bricks share identical lookdev.

uniform sampler2D albedo_tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D normal_tex : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D orm_tex : filter_linear_mipmap_anisotropic, repeat_enable;

uniform sampler2D moss_albedo_tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D moss_normal_tex : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;

uniform vec3 tint_color : source_color = vec3(0.86, 0.89, 0.94);
uniform float uv_scale = 1.0;
uniform float normal_scale = 1.15;
uniform float ao_strength = 0.85;
uniform float roughness_scale = 0.95;
uniform float metallic_scale = 0.0;
uniform float moss_amount = 0.28;
uniform float moss_world_scale = 0.28;
uniform float damp_height = 1.25;
uniform float damp_strength = 0.32;
uniform float macro_variation = 0.16;
uniform bool use_world_triplanar = false;
uniform float triplanar_scale = 0.42;

varying vec3 v_world_pos;
varying vec3 v_world_normal;

float hash31(vec3 p) {
	p = fract(p * 0.1031);
	p += dot(p, p.yzx + 33.33);
	return fract((p.x + p.y) * p.z);
}

float value_noise(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
	float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
	float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
	float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
	float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
	float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
	float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
	float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
	float nx00 = mix(n000, n100, f.x);
	float nx10 = mix(n010, n110, f.x);
	float nx01 = mix(n001, n101, f.x);
	float nx11 = mix(n011, n111, f.x);
	return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float fbm(vec3 p) {
	float v = 0.0;
	float a = 0.5;
	for (int i = 0; i < 3; i++) {
		v += a * value_noise(p);
		p *= 2.13;
		a *= 0.5;
	}
	return v;
}

vec4 sample_triplanar(sampler2D tex, vec3 wp, vec3 blend) {
	vec4 cx = texture(tex, wp.zy * triplanar_scale);
	vec4 cy = texture(tex, wp.xz * triplanar_scale);
	vec4 cz = texture(tex, wp.xy * triplanar_scale);
	return cx * blend.x + cy * blend.y + cz * blend.z;
}

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_world_normal = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec3 blend = pow(abs(v_world_normal), vec3(6.0));
	blend /= max(blend.x + blend.y + blend.z, 0.0001);

	vec3 base_col;
	vec3 base_nrm;
	vec3 orm;

	if (use_world_triplanar) {
		base_col = sample_triplanar(albedo_tex, v_world_pos, blend).rgb;
		base_nrm = sample_triplanar(normal_tex, v_world_pos, blend).rgb;
		orm = sample_triplanar(orm_tex, v_world_pos, blend).rgb;
	} else {
		vec2 uv = UV * uv_scale;
		base_col = texture(albedo_tex, uv).rgb;
		base_nrm = texture(normal_tex, uv).rgb;
		orm = texture(orm_tex, uv).rgb;
	}

	// Macro non-repeating weathering variation across fortress walls
	float macro_n = fbm(v_world_pos * 0.22);
	float micro_n = fbm(v_world_pos * 0.95);
	float grime = mix(1.0 - macro_variation, 1.0 + macro_variation * 0.45, macro_n);
	// Patina is baked in linear vertex color. Preserve its hue and break up
	// vertical runoff without adding another texture fetch or another noise octave.
	float wall = 1.0 - abs(v_world_normal.y);
	float streak = smoothstep(0.40, 0.69, micro_n) * wall * (1.0 - orm.r);
	vec3 col = base_col * tint_color * grime * mix(vec3(1.0), COLOR.rgb, 0.58);
	col *= 1.0 - 0.29 * streak;

	// Crevice + upward-facing moss accumulation
	float up_mask = smoothstep(0.32, 0.82, v_world_normal.y);
	float crevice = 1.0 - smoothstep(0.25, 0.85, orm.r);
	float moss_noise = smoothstep(0.38, 0.72, fbm(v_world_pos * 0.35 + vec3(3.1, 0.0, 7.4)));
	float moss_mask = clamp((up_mask * 0.75 + crevice * 0.45) * moss_noise * moss_amount * 2.2, 0.0, 0.85);

	vec2 moss_uv = v_world_pos.xz * moss_world_scale + v_world_pos.xy * (moss_world_scale * 0.5);
	vec3 moss_col = texture(moss_albedo_tex, moss_uv).rgb * vec3(0.72, 0.82, 0.65);
	vec3 moss_nrm = texture(moss_normal_tex, moss_uv).rgb;

	col = mix(col, moss_col, moss_mask);
	vec3 final_nrm = mix(base_nrm, moss_nrm, moss_mask * 0.7);
	float rough = mix(clamp(orm.g * roughness_scale, 0.15, 0.98), 0.92, moss_mask);

	// Ground-contact dampness near Y <= damp_height
	float damp = (1.0 - smoothstep(0.15, damp_height, v_world_pos.y)) * damp_strength * (0.65 + 0.35 * micro_n);
	col *= (1.0 - damp * 0.42);
	rough = mix(rough, 0.38, clamp(damp * 0.65 + streak * 0.24, 0.0, 1.0));

	ALBEDO = col;
	NORMAL_MAP = final_nrm;
	NORMAL_MAP_DEPTH = normal_scale;
	AO = mix(1.0, orm.r, ao_strength);
	ROUGHNESS = rough;
	METALLIC = orm.b * metallic_scale;
}
