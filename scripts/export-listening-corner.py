"""Build the listening corner in room millimetres. Bake three colour sets on one static mesh."""
from functools import lru_cache
from math import cos, sin, pi, tau
from pathlib import Path
from random import Random
import sys

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np


INK = "242543"
WOOD = "a66b62"
EDGE = "e0a077"
CREAM = "ffe5bf"
BRASS = "edb668"
JADE = "74caba"
BERRY = "ea6575"
LAMP = "fff6c3"


@lru_cache(None)
def rgb(dye):
    return np.array(list(bytes.fromhex(dye)), dtype=float)


class Model:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.pigments = []
        self.normals = []

    def surface(self, points, faces, dye, normals=None):
        start = len(self.vertices)
        self.vertices.extend(points)
        self.faces.extend(tuple(start+index for index in face) for face in faces)
        self.pigments.extend([rgb(dye)]*len(points) if isinstance(dye, str) else dye)
        self.normals.extend(normals if normals is not None else [(0,-1,0)]*len(points))

    def patch(self, rows, dye, smooth=False):
        width = len(rows[0])
        points = np.array(rows).reshape(-1,3)
        faces = [(index,index+1,index+width+1,index+width) for index in range(len(points)-width)
                 if index%width != width-1]
        normals = None
        if smooth:
            along, across = np.gradient(np.array(rows), axis=(0,1))
            normals = unit(np.cross(across, along).reshape(-1,3))
        self.surface(points, faces, dye, normals)

    def export(self, name, colours, light=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(np.asarray(self.vertices)/1000, [], self.faces)
        mesh.update()
        if light is not None:
            levels = mesh.attributes.new("_LIGHT", "FLOAT_VECTOR", "POINT")
            levels.data.foreach_set("vector", light.astype(np.float32).ravel())
        for period, colour in zip(("_DAYLIGHT", "_DUSK", "_NIGHT"), colours):
            srgb = np.clip(colour, 0, 255)/255
            linear = np.where(srgb<.04045, srgb/12.92, ((srgb+.055)/1.055)**2.4)
            layer = mesh.attributes.new(period, "FLOAT_VECTOR", "POINT")
            layer.data.foreach_set("vector", linear.astype(np.float32).ravel())
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.select_set(True)


room = Model()


def unit(values):
    return values / np.maximum(1e-6, np.linalg.norm(values, axis=-1, keepdims=True))


@lru_cache(None)
def block(size, bevel):
    mesh = bmesh.new()
    bmesh.ops.create_cube(mesh, size=1)
    for vertex in mesh.verts:
        vertex.co = Vector([component*scale for component,scale in zip(vertex.co,size)])
    if bevel:
        bmesh.ops.bevel(mesh, geom=list(mesh.edges), offset=bevel, segments=2, affect="EDGES")
    mesh.normal_update()
    parts = [(np.array([vertex.co[:] for vertex in face.verts]), face.normal[:]) for face in mesh.faces]
    mesh.free()
    return parts


def box(center, size, dye, bevel=0, tilt=0):
    turn = np.array([[cos(tilt),0,-sin(tilt)],[0,1,0],[sin(tilt),0,cos(tilt)]])
    for points,normal in block(size, bevel):
        room.surface(points@turn+center, [range(len(points))], dye, [normal@turn]*len(points))


def rod(start, end, radius, dye, sides=10, tip=None):
    start, end = np.array(start), np.array(end)
    axis = unit(end-start)
    right = unit(np.cross(axis, (0,0,1) if abs(axis[2])<.9 else (0,1,0)))
    up = np.cross(axis, right)
    rim = np.array([right*cos(angle)+up*sin(angle) for angle in np.arange(sides)*tau/sides])
    base = start+radius*rim
    cap = end+(radius if tip is None else tip)*rim
    sidestrip = [(index,(index+1)%sides,(index+1)%sides+sides,index+sides) for index in range(sides)]
    room.surface(np.vstack((base,cap)), sidestrip, dye, np.vstack((rim,rim)))
    room.surface(base, [range(sides)], dye, [-axis]*sides)
    room.surface(cap, [range(sides)], dye, [axis]*sides)


def line(points, radius, dye):
    for start,end in zip(points, points[1:]):
        rod(start,end,radius,dye,6)


def cabinet():
    box((916,2040,92), (685,300,178), "483556", 5)
    box((916,2040,385), (740,350,576), "573954", 6)
    box((916,1851,388), (710,16,557), "1f203e")
    for across in (557,975,1275):
        box((across,2025,390), (24,378,574), WOOD, 3)
    box((916,2034,115), (746,396,35), WOOD, 4)
    box((916,2029,685), (756,404,39), WOOD, 5)
    box((916,1827,695), (748,3,5), EDGE)
    box((916,1831,655), (730,10,12), "50354b")
    for height in (265,533):
        box((1125,1851,height), (267,27,251), "696b95", 6)
        box((1125,1835,height+71), (125,10,14), INK, 3)
        box((1125,1828,height+72), (104,8,7), BRASS, 2)
    box((766,1890,562), (393,110,17), WOOD, 2)
    for index,colour in enumerate(("c99580","796993","4f8386","bc696d")):
        across = (757,740,762,772)[index]
        height = 581+index*20
        box((across,1978,height), (306,284,18), colour, 2)
        jacket = Print(across-152,1834,height-9)
        jacket.rectangle(0,8,5,31,8,CREAM)
        jacket.rectangle(0,248,1,6,16,INK)
        jacket.rectangle(0,260,1,3,16,INK)
        jacket.rectangle(0,56,6,47+18*index,3,INK)
        jacket.disc(0,288,9,5,BRASS,9)
    random = Random(39)
    left = 579
    while left<835:
        width = random.randint(8,21)
        height = random.randint(337,377)
        front = random.randint(1827,1841)
        colour = random.choice(("64789e","bc7069","dcb585","487289","2e324b","5ca6a0","94658b"))
        box((left+width/2,front+157,133+height/2), (width,314,height), colour, 1)
        jacket = Print(left,front-1,133)
        jacket.rectangle(0,1,0,width-2,height,"393257",colour)
        jacket.rectangle(1,1,height-19,width-2,7,INK)
        jacket.rectangle(1,1,height-10,width-2,3,BRASS)
        for offset in (22,31,random.randint(170,300)):
            jacket.rectangle(1,1,offset,width-2,4,CREAM)
        if width>13:
            jacket.rectangle(1,3,height-101,width-6,67,"323450")
            for offset in range(44,93,9):
                jacket.rectangle(2,5,height-offset,width-10,4,colour)
            jacket.disc(1,width/2,49,5,BRASS,9)
        else:
            jacket.rectangle(1,2,67,width-4,32,colour)
        left += width+3
    for index,colour in enumerate(("697a9d","e28c83","cdaf8c","347574")):
        across = left+32+index*14
        box((across,1994,310), (13,328,352), colour, 1, .15)
        box((across+18,1829,431), (10,3,41), INK, 0, .15)
        box((across-22,1829,166), (10,3,12), BRASS, 0, .15)


def lid(depth, width, height, radius, dye):
    corners = []
    for quadrant,(horizontal,vertical) in enumerate(((1,1),(-1,1),(-1,-1),(1,-1))):
        for angle in np.linspace(quadrant*pi/2,(quadrant+1)*pi/2,7):
            corners.append((759+horizontal*(width/2-radius)+radius*cos(angle),
                            depth,950+vertical*(height/2-radius)+radius*sin(angle)))
    room.surface(corners,[range(len(corners))],dye)


def deck():
    for across in (620,898):
        rod((across,1906,705),(across,1906,725),21,INK)
    box((759,2040,755), (373,338,78), "468787", 12)
    box((759,2040,774), (381,346,58), JADE, 9)
    box((759,2040,805), (358,320,9), INK, 3)
    box((759,2201,945), (369,30,310), "539795", 12)
    lid(2183,380,318,23,"448a86")
    lid(2181,374,312,21,"a5d6b9")
    lid(2179,368,306,20,JADE)
    lid(2175,338,272,15,"274958")
    lid(2172,330,264,13,"386371")
    lid(2168,322,256,12,"65aea5")
    box((759,2175,1103),(320,4,3),"d4f0cd")
    for across in (592,926):
        box((across,2170,1065),(24,14,29),BRASS,4)
        box((across,2162,1065),(12,4,10),WOOD,1)
    for across in (592,925):
        box((across,1868,767), (19,10,26), BRASS, 3)
        box((across,2180,811), (32,21,42), BRASS, 3)
    box((757,1866,771), (135,8,29), INK, 3)
    box((757,1859,770), (116,11,15), WOOD, 3)
    for across in (838,869):
        rod((across,1867,771),(across,1850,771),12,INK,16)
        rod((across,1850,771),(across,1847,771),9,BRASS,16)
        box((across,1846,777),(2,1,7),INK)
    for across in (700,814):
        rod((across,1853,771),(across,1850,771),4,BRASS)
    box((759,1863,795),(332,6,4),"a8e4c8")
    for across in range(615,676,9):
        box((across,1865,771), (4,5,21), "34536c")
    base = 810
    for height,radius,colour in ((818,143,INK),(822,142,"bfc0c4"),(827,141,"121730"),
                                 (828,116,"454265"),(829,110,"141731"),(830,48,BERRY),
                                 (831,15,CREAM),(845,4,BRASS)):
        rod((735,2038,base),(735,2038,height),radius,colour,48)
        base = height
    for angle,span in ((.52,.15),(.73,.04),(pi+.52,.15),(pi+.73,.04)):
        gleam = [(735+radius*cos(phase),2038+radius*sin(phase),829.4)
                 for radius,phase in ((51,angle),(137,angle),(137,angle+span),(51,angle+span))]
        room.surface(gleam,[(0,1,2,3)],"535577",[(0,0,1)]*4)
    rod((898,2138,810),(898,2138,856),21,"928da3",16)
    line([(901,2148,855),(909,2012,855),(855,1965,846)],5,CREAM)
    box((854,1962,842), (28,29,22), BERRY, 4)
    box((854,1962,831), (18,22,7), INK, 2)
    rod((901,1917,808),(901,1917,824),14,BRASS,16)


class Print:
    def __init__(self, left, depth, bottom):
        self.left, self.depth, self.bottom = left, depth, bottom

    def shape(self, layer, outline, colour):
        points = [(self.left+across,self.depth-layer*.25,self.bottom+height) for across,height in outline]
        room.surface(points, [range(len(points))], colour, [(0,0,0)]*len(points))

    def rectangle(self, layer, left, bottom, width, height, colour, top=None):
        ink = colour if top is None else [rgb(colour)]*2+[rgb(top)]*2
        self.shape(layer, [(left,bottom),(left+width,bottom),(left+width,bottom+height),(left,bottom+height)], ink)

    def disc(self, layer, across, height, radius, colour, sides=48):
        self.shape(layer, [(across+radius*cos(angle),height+radius*sin(angle))
                           for angle in np.arange(sides)*tau/sides],colour)

    def glint(self, layer, across, height, size, colour):
        self.shape(layer, [(across+size*horizontal,height+size*vertical) for horizontal,vertical in
                           ((0,1),(.21,.21),(.8,0),(.21,-.21),(0,-1),(-.21,-.21),(-.8,0),(-.21,.21))],colour)

    def text(self, layer, body, left, bottom, width, height, colour, slant=0):
        font = bpy.data.curves.new("Lettering", "FONT")
        font.body, font.shear, font.resolution_u = body, slant, 3
        font.space_character = 1.12
        obj = bpy.data.objects.new("Lettering", font)
        bpy.context.scene.collection.objects.link(obj)
        bpy.context.view_layer.update()
        mesh = obj.to_mesh()
        coords = np.array([vertex.co[:2] for vertex in mesh.vertices])
        coords = (coords-coords.min(axis=0))/np.ptp(coords,axis=0)
        points = [(self.left+left+width*across,self.depth-layer*.25,self.bottom+bottom+height*rise)
                  for across,rise in coords]
        room.surface(points,[face.vertices[:] for face in mesh.polygons],colour,[(0,0,0)]*len(points))
        obj.to_mesh_clear()
        bpy.data.objects.remove(obj,do_unlink=True)
        bpy.data.curves.remove(font)


def night_transit():
    poster = Print(615,2209,1193)
    poster.rectangle(0,0,0,390,400,INK)
    poster.rectangle(1,0,117,390,151,"ff9b75","965585")
    poster.rectangle(1,0,268,390,132,"965585","252e61")
    poster.disc(2,264,270,76,"ffdf9a",64)
    random = Random(39)
    for index in range(33):
        across, height = random.randint(8,380),random.randint(249,386)
        if (across-264)**2+(height-270)**2>83**2:
            poster.glint(3,across,height,random.choice((2,3,4,7)),CREAM)
    for left,height,width in ((0,266,56),(68,296,122),(123,278,101),(266,247,124),(301,232,89),(181,222,78)):
        poster.rectangle(3,left,height,width,4,"ed9992")
    poster.glint(4,153,336,17,CREAM)
    poster.glint(4,63,310,10,BRASS)
    for level,dye in enumerate(("975478","64406c","343563")):
        left = 0
        while left<390:
            width = random.randint(13,38)
            height = random.randint(46,105)+abs(left-213)*.28-level*21
            poster.rectangle(4+level*2,left,116,min(390-left,width),height,dye)
            if left+9<390:
                poster.rectangle(4+level*2,left+4,112+height,5,random.choice((10,24,40)),dye)
            for row in range(0,int(height-12),11):
                for offset in range(4,width-4,9):
                    if left+offset<386 and random.random()<.27:
                        poster.rectangle(5+level*2,left+offset,119+row,4,5,random.choice(("ffa66f","faa9a0","58b9ba")))
            left += width
    poster.rectangle(10,0,97,390,35,INK)
    poster.rectangle(11,0,128,390,4,BRASS)
    for left in (41,150,259):
        poster.rectangle(11,left,137,105,33,"70c9be")
        poster.rectangle(12,left,141,105,4,BERRY)
        poster.rectangle(12,left+4,170,97,4,CREAM)
        for window in range(7):
            across = left+4+window*14
            poster.rectangle(13,across,149,10,15,INK)
            poster.rectangle(14,across+1,152,8,10,CREAM if window%3 else BRASS)
        for wheel in (left+18,left+88):
            poster.disc(12,wheel,136,5,INK,9)
    poster.rectangle(12,357,140,7,7,CREAM)
    for left in (18,300):
        poster.rectangle(15,left,109,5,137,INK)
        poster.rectangle(15,left-13,231,39,5,INK)
    for start in (228,216):
        for step in range(12):
            left = 32.5*step
            rise = lambda position: start+32*((position-162)/196)**2
            poster.shape(16,[(left,rise(left)),(left+32.5,rise(left+32.5)),
                             (left+32.5,rise(left+32.5)+2),(left,rise(left)+2)],INK)
    poster.text(17,"NIGHT TRANSIT",15,51,358,41,CREAM,.18)
    poster.rectangle(17,17,36,356,3,"548eaa")
    poster.text(17,"MOONGATE  FM",19,13,146,15,JADE)
    poster.text(17,"039",328,12,45,17,BRASS)
    for index in range(12):
        poster.rectangle(17,232+index*6,12,3,random.randint(5,16),"ce7378")


def vinyl():
    sleeve = Print(964,2100,707)
    sleeve.disc(0,214,151,141,"14172f",72)
    for radius in range(116,139,8):
        sleeve.disc(1+(139-radius)//8,214,151,radius,"484670",64)
        sleeve.disc(1.4+(139-radius)//8,214,151,radius-2,"1c1d39",64)
    sleeve.shape(5,[(214,151),(327,226),(344,194)],"444567")
    sleeve.disc(6,214,151,49,BRASS)
    sleeve.disc(7,214,151,15,BERRY)
    sleeve.disc(8,214,151,4,INK,10)
    sleeve.rectangle(9,-31,0,270,285,"eb8a78","feb58d")
    sleeve.disc(10,119,149,80,"ffe4ac")
    for index,colour in enumerate(("bb4961","775184","3e6d85","243052")):
        outline = [(across,109+27*cos(across/49+index*.6)-index*19) for across in np.linspace(-31,239,24)]
        sleeve.shape(11+index,[(-31,0),*outline,(239,0)],colour)
    sleeve.glint(16,114,171,54,"3a3a67")
    sleeve.glint(16,166,196,21,"bf495e")
    sleeve.glint(16,68,154,12,"bf495e")
    sleeve.text(17,"SUNDOWN",15,245,190,25,INK,.18)
    sleeve.rectangle(17,12,17,8,215,CREAM)
    sleeve.rectangle(17,27,17,3,215,CREAM)
    box((1068,2107,847), (271,12,284), "873b53", 1)
    box((1127,2175,816), (116,120,223), "574159", 3)


def emblem():
    stamp = Print(759,2165,955)
    stamp.disc(1,0,17,48,"fff0d5")
    stamp.disc(2,16,29,40,"65aea5")
    stamp.glint(3,16,26,24,CREAM)
    stamp.glint(3,48,55,10,CREAM)
    stamp.text(4,"MOONGATE",-84,-67,168,22,CREAM)
    for offset in (-131,86):
        for step in (0,9,18):
            stamp.rectangle(2,offset,step+1,45,3,"b3e1cc")



def art():
    box((810,2231,1393), (444,32,454), INK, 4)
    box((810,2214,1393), (419,5,429), "ebc599")
    night_transit()
    emblem()
    vinyl()
    box((1340,2112,1287), (573,260,26), WOOD, 4)
    box((1340,1981,1293), (562,3,4), EDGE)
    for across in (1110,1540):
        box((across,2226,1214), (15,28,144), INK, 3)
        line([(across,2205,1167),(across,2029,1273)],7,INK)


def tram():
    box((1178,2110,1312), (248,238,23), "253050", 5)
    box((1178,2109,1324), (243,229,4), BRASS, 1)
    box((1178,1990,1311), (80,4,12), BRASS, 1)
    for across in (1145,1211):
        rod((across,1988,1311),(across,1986,1311),2,INK,8)
    start = len(room.vertices)
    glass, body, rim = "203359", "ffebbe", "71879d"
    for side in (-1,1):
        across = side*53
        box((across,0,4),(10,184,8),rim,1)
        for depth in (-46,46):
            rod((across-10,depth,21),(across+10,depth,21),14,INK,16)
    box((0,0,27),(140,142,23),INK,4)
    box((0,0,42),(173,170,17),rim,4)
    box((0,0,110),(170,166,137),body,13)
    box((0,0,65),(172,168,36),"38bcaa",5)
    box((0,0,54),(174,170,7),BERRY,2)
    box((0,0,178),(175,172,17),rim,7)
    box((0,-86,174),(160,4,4),"9dd6cf",1)
    box((0,16,190),(109,74,11),"c6bbb0",4)
    box((0,-81,125),(154,12,88),glass,5)
    box((0,-88,154),(64,4,21),INK,1)
    sign = Print(0,-91,0)
    sign.text(1,"039",-21,147,42,14,"ffbd56")
    for side in (-1,1):
        across = 38*side
        box((across,-88,113),(67,5,53),"588298",2)
        box((across,-91,98),(64,2,17),"344064")
        sign.shape(2,[(across-26,91),(across+3,139),(across+20,139),(across-9,91)],"a1bfbc")
        line([(across-20,-93,89),(across+14,-93,100)],1.8,INK)
        for height,radius in ((155,7),(70,11)):
            rod((side*58,-85,height),(side*58,-92,height),radius,INK,16)
            rod((side*58,-92,height),(side*58,-94,height),radius-2,BRASS,16)
            rod((side*58,-94,height),(side*58,-95,height),radius-4,LAMP,16)
        box((side*39,-90,39),(45,5,5),"afbbc3",1)
        box((across,-86,36),(47,6,7),INK)
    rod((0,-86,66),(0,-93,66),15,"c03e53",20)
    sign.glint(12,0,66,11,CREAM)
    box((0,-87,27),(27,20,12),INK,2)
    for depth in (-46,0,46):
        box((85,depth,123),(3,40,60),glass,1)
        box((87,depth,124),(2,34,50),"456383")
        box((88,depth,121),(1,35,3),INK)
        room.surface([(89,depth+offset,rise) for offset,rise in ((-16,129),(-6,148),(8,148),(-2,129))],
                     [(0,1,2,3)],"7b9bae",[(1,0,0)]*4)
    for depth in (-24,24):
        box((87,depth,107),(2,3,125),rim)
    for across in (-35,35):
        line([(across,12,196),(across,-27,218),(across,16,242)],3,"3c4964")
    rod((-62,16,243),(62,16,243),3.5,rim)
    angle = .74
    turn = np.array([[cos(angle),-sin(angle),0],[sin(angle),cos(angle),0],[0,0,1]])
    room.vertices[start:] = np.array(room.vertices[start:])@turn+[1178,2110,1326]
    room.normals[start:] = np.array(room.normals[start:])@turn



def couch(across,depth,height):
    return np.array((1355+.95*across+.312*depth,1190-.312*across+.95*depth,height))


def cushion(center, radius, dye, pitch=0, roll=0, piping=None):
    def signed(value):
        return np.sign(value)*abs(value)**.46

    def point(across,depth,height):
        return couch(center[0]+across*cos(roll)+height*sin(roll),
                     center[1]+depth*cos(pitch)+height*sin(pitch),
                     center[2]+height*cos(roll)*cos(pitch)-depth*sin(pitch)-across*sin(roll))

    rows = []
    for latitude in np.linspace(-pi/2,pi/2,21):
        ring = []
        for longitude in np.linspace(0,tau,41):
            across = radius[0]*signed(cos(latitude)*cos(longitude))
            depth = radius[1]*signed(cos(latitude)*sin(longitude))
            height = radius[2]*signed(sin(latitude))
            ring.append(point(across,depth,height))
        rows.append(ring)
    room.patch(rows,dye,True)
    if piping:
        line([point(radius[0]*signed(.9*cos(angle)), -radius[1]*signed(.45), radius[2]*signed(.9*sin(angle)))
              for angle in np.linspace(0,tau,57)],3,piping)


def armchair():
    cushion((0,257,501),(447,117,391),"436b80",.12)
    cushion((0,-82,318),(370,296,115),"53798b")
    cushion((-352,-35,362),(113,365,251),"496f84")
    cushion((-178,53,614),(205,102,217),"ffddab",.31,-.21,"baa58f")


def rug():
    box((1120,1430,6), (1290,1020,10), "b18263", 4)
    for offset in (488,498,520):
        box((offset,1430,12), (5,1006,2), "dcc0ac")



def fabric_occlusion(tree, points, normals):
    samples = 48
    azimuth = np.arange(samples)*pi*(3-np.sqrt(5))
    rise = (np.arange(samples)+.5)*2/samples-1
    radius = np.sqrt(1-rise**2)
    rays = np.column_stack((radius*np.cos(azimuth),radius*np.sin(azimuth),rise))
    blocked = np.zeros(len(points))
    for ray in rays:
        weight = normals@ray
        for index in np.flatnonzero(weight>0):
            distance = tree.ray_cast(points[index]+normals[index]*2,ray,145)[3]
            if distance is not None:
                blocked[index] += weight[index]*(1-distance/145)
    return np.clip(blocked*4/samples,0,1)


def colours(tree, model, chair):
    points = np.array(room.vertices)
    normals = np.array(room.normals)
    pigment = np.array(room.pigments)
    across,depth,height = points.T
    printed = np.linalg.norm(normals,axis=1)==0
    rays = unit(np.array([[-.70,-.29,.71],[-1.10,-.47,.46],[-.56,-.64,.44]]))
    light = .37+.46*(normals@rays.T)+.1*normals[:,2,None]
    for vertex in np.flatnonzero(~printed[:chair.start]):
        point = points[vertex]
        for index,ray in enumerate(rays):
            if tree.ray_cast(point+ray*2,ray,850)[0] is not None:
                light[vertex,index] -= .21
    occlusion = fabric_occlusion(tree,points[chair],normals[chair])[:,None]
    skylight = (height[chair]-560-.45*(across[chair]-1000))/920
    fabric = .79+.26*light[chair]-.48*occlusion
    light[chair] = np.minimum(.80,.42+.16*light[chair]+skylight[:,None])
    light[printed] = .68
    light[model] += .06
    headlights = (pigment==rgb(LAMP)).all(axis=1)
    lining = (depth==2168)&(normals[:,1]<-.99)
    light[lining] = .55+(height[lining,None]-987-.53*(across[lining,None]-759))/680
    inset = (height<650)&(across<970)&(depth>1800)
    pigment[inset] *= .78
    strip = np.exp(-np.linalg.norm(points-[482,2214,664],axis=1)[:,None]/244)
    day = pigment*[.69,.77,.81]+[9,12,30]
    dusk = pigment*[.56,.39,.42]+[19,8,25]
    mint = np.clip((pigment[:,1]-pigment[:,0]-16)/68,0,1)
    dusk += mint[:,None]*[-15,15,14]
    night = pigment*[.22,.28,.39]+[3,7,19]+(pigment*[.86,.49,.15]+[24,15,3])*strip
    night[headlights] = rgb("ca985a")
    for level,paint in zip(fabric.T,(day,dusk,night)):
        paint[chair] *= level[:,None]
    return (day,dusk,night),np.clip(light,0,1)



def contacts(tree):
    plane = Model()
    weights = []

    def project(rows, rays, reach):
        plane.patch(rows,INK)
        for row in rows:
            for point in row:
                distance = [tree.ray_cast(point,ray,reach*2)[3] for ray in rays]
                weights.append(sum(1/(1+hit/reach)**2 for hit in distance if hit is not None)/len(rays))

    project([[(across,2247,height) for across in range(480,1581,16)]
             for height in [0,105,250,480,620,*range(645,1690,16)]],
            [(0,-1,.1),(-.2,-1,.3),(-.5,-1,.43),(-.45,-1,.74),(-.75,-1,.48)],240)
    up = [(0,0,1),(-.55,-.4,1),(.46,.27,1),(.03,-.48,1),(-.35,.25,1)]
    project([[(across,depth,1) for across in range(464,1410,31)]
             for depth in range(1780,2240,31)],up,170)
    project([[(across,depth,705) for across in range(545,1290,12)]
             for depth in range(1833,2220,12)],up,100)
    project([[(across,depth,1301) for across in range(1060,1490,12)]
             for depth in range(1990,2237,12)],up,110)
    shade = np.array(weights)[:,None]
    plane.export("Contacts", [255-shade*rgb(dye) for dye in ("997d5d","989077","867151")])


def build(output):
    bpy.ops.object.select_all(action="DESELECT")
    cabinet()
    deck()
    art()
    rug()
    model_start = len(room.vertices)
    tram()
    chair_start = len(room.vertices)
    armchair()
    tree = BVHTree.FromPolygons(room.vertices,room.faces)
    room.export("Listening corner", *colours(tree, slice(model_start,chair_start), slice(chair_start,None)))
    contacts(tree)
    bpy.ops.export_scene.gltf(filepath=str(output/"listening-corner.glb"),use_selection=True,
        export_materials="NONE",export_normals=False,export_animations=False,export_attributes=True)


if __name__=="__main__":
    build(Path(sys.argv[sys.argv.index("--")+1]).resolve())
