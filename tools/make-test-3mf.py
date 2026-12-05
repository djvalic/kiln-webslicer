#!/usr/bin/env python3
"""Small 3MF projects for the 3MF reader's tests (tools/test_threemf.mjs).

    tools/make-test-3mf.py OUT_DIR

bambu.3mf   Bambu Studio / OrcaSlicer layout: a 3D/Objects/ file per object,
            two plates, per object and per part filament, a modifier part
            (must be skipped), filament colours in project_settings.config.
prusa.3mf   PrusaSlicer layout: one mesh with two volumes (triangle ranges)
            on extruders 1 and 2, colours in Slic3r_PE.config.
plain.3mf   Plain 3MF: two objects coloured by a colorgroup, no slicer files.
painted.3mf One object with paint_color on some triangles.
"""
import os, sys, zipfile

def cube(x0, y0, z0, s):
    v = [(x0 + dx * s, y0 + dy * s, z0 + dz * s) for dz in (0, 1) for dy in (0, 1) for dx in (0, 1)]
    t = [(0, 2, 1), (1, 2, 3), (4, 5, 6), (5, 7, 6), (0, 1, 4), (1, 5, 4),
         (2, 6, 3), (3, 6, 7), (0, 4, 2), (2, 4, 6), (1, 3, 5), (3, 7, 5)]
    return v, t

def mesh_xml(v, t, extra=lambda i: ""):
    vs = "".join(f'<vertex x="{x:g}" y="{y:g}" z="{z:g}"/>' for x, y, z in v)
    ts = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"{extra(i)}/>' for i, (a, b, c) in enumerate(t))
    return f"<mesh><vertices>{vs}</vertices><triangles>{ts}</triangles></mesh>"

HEAD = ('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" '
        'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">')
RELS = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360f8cf000002020100e2213bc80000000049454e44ae426082")

def bambu(path):
    # object 2: parts 1 (cube, filament 1) and 3 (cube on top, filament 2) and
    # 5 (modifier); object 7: one part 6 on filament 3, on plate 2
    a = cube(0, 0, 0, 10); b = cube(0, 0, 10, 10); m = cube(2, 2, 2, 4); c = cube(0, 0, 0, 5)
    obj1 = HEAD + "<resources>" + "".join(
        f'<object id="{i}" type="model">{mesh_xml(*g)}</object>' for i, g in ((1, a), (3, b), (5, m))) + "</resources><build/></model>"
    obj2 = HEAD + f'<resources><object id="6" type="model">{mesh_xml(*c)}</object></resources><build/></model>'
    root = (HEAD + '<resources>'
            '<object id="2" type="model"><components>'
            '<component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
            '<component p:path="/3D/Objects/object_1.model" objectid="3" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
            '<component p:path="/3D/Objects/object_1.model" objectid="5" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
            '</components></object>'
            '<object id="7" type="model"><components>'
            '<component p:path="/3D/Objects/object_7.model" objectid="6" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
            '</components></object></resources>'
            '<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 0" printable="1"/>'
            '<item objectid="7" transform="1 0 0 0 1 0 0 0 1 400 100 0" printable="1"/></build></model>')
    settings = ('<?xml version="1.0" encoding="UTF-8"?><config>'
                '<object id="2"><metadata key="name" value="Tower"/><metadata key="extruder" value="1"/>'
                '<part id="1" subtype="normal_part"><metadata key="name" value="Base"/></part>'
                '<part id="3" subtype="normal_part"><metadata key="name" value="Top"/><metadata key="extruder" value="2"/></part>'
                '<part id="5" subtype="modifier_part"><metadata key="name" value="Modifier"/></part></object>'
                '<object id="7"><metadata key="name" value="Small"/><metadata key="extruder" value="3"/>'
                '<part id="6" subtype="normal_part"><metadata key="name" value="Small"/></part></object>'
                '<plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value="Two colours"/>'
                '<metadata key="thumbnail_file" value="Metadata/plate_1.png"/>'
                '<model_instance><metadata key="object_id" value="2"/><metadata key="instance_id" value="0"/></model_instance></plate>'
                '<plate><metadata key="plater_id" value="2"/><metadata key="plater_name" value="One colour"/>'
                '<model_instance><metadata key="object_id" value="7"/><metadata key="instance_id" value="0"/></model_instance></plate>'
                '</config>')
    project = '{"filament_colour": ["#FF0000", "#00ff00", "#0000FF"], "filament_type": ["PLA", "PETG", "PLA"]}'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", root)
        z.writestr("3D/Objects/object_1.model", obj1)
        z.writestr("3D/Objects/object_7.model", obj2)
        z.writestr("Metadata/model_settings.config", settings)
        z.writestr("Metadata/project_settings.config", project)
        z.writestr("Metadata/plate_1.png", PNG)

def prusa(path):
    a = cube(0, 0, 0, 10); b = cube(20, 0, 0, 10)
    v = a[0] + b[0]; t = a[1] + [(x + 8, y + 8, z + 8) for x, y, z in b[1]]
    root = HEAD + f'<resources><object id="1" type="model">{mesh_xml(v, t)}</object></resources>' \
                  '<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 50 50 0"/></build></model>'
    conf = ('<?xml version="1.0" encoding="UTF-8"?><config><object id="1" instances_count="1">'
            '<metadata type="object" key="name" value="Pair"/><metadata type="object" key="extruder" value="1"/>'
            '<volume firstid="0" lastid="11"><metadata type="volume" key="name" value="Left"/>'
            '<metadata type="volume" key="extruder" value="1"/></volume>'
            '<volume firstid="12" lastid="23"><metadata type="volume" key="name" value="Right"/>'
            '<metadata type="volume" key="extruder" value="2"/></volume></object></config>')
    ini = '; extruder_colour = "#112233;#445566"\n; filament_colour = "#FFFFFF;#000000"\n; filament_type = PLA;PLA\n'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", root)
        z.writestr("Metadata/Slic3r_PE_model.config", conf)
        z.writestr("Metadata/Slic3r_PE.config", ini)

def plain(path):
    a = cube(0, 0, 0, 10); b = cube(15, 0, 0, 10)
    root = (HEAD + '<resources><colorgroup id="9"><color color="#FFAA00FF"/><color color="#0055FFFF"/></colorgroup>'
            f'<object id="1" type="model" pid="9" pindex="0">{mesh_xml(*a)}</object>'
            f'<object id="2" type="model" pid="9" pindex="1">{mesh_xml(*b)}</object></resources>'
            '<build><item objectid="1"/><item objectid="2"/></build></model>')
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", root)

def painted(path):
    a = cube(0, 0, 0, 10)
    root = HEAD + '<resources><object id="1" type="model">' + mesh_xml(*a, extra=lambda i: ' paint_color="8"' if i < 2 else "") + \
           '</object></resources><build><item objectid="1"/></build></model>'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", root)

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(out, exist_ok=True)
    for name, fn in (("bambu", bambu), ("prusa", prusa), ("plain", plain), ("painted", painted)):
        fn(os.path.join(out, name + ".3mf"))
