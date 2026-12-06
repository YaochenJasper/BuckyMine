import type { PresetId } from './fullerene'

export type AtlasId = PresetId | 'endless-graphene' | 'endless-cnt'
export interface AtlasEntry {
  id: AtlasId
  name: string
  formulaSymbol: string
  formulaSub: string
  category: 'cage' | 'exotic' | 'manifold' | 'endless'
  provenance: '真实制备' | '理论预测' | '数学奇观'
  summary: string
  ringSystem: string
  chi: number
  supportsUnroll?: boolean
}

export const ATLAS_CATALOG: readonly AtlasEntry[] = [
  {
    id: 'c20', name: '正十二面体富勒烯', formulaSymbol: 'C', formulaSub: '20', category: 'cage',
    provenance: '真实制备', ringSystem: '5 元环', chi: 2,
    summary: '十二个五元环沿边闭合，构成正十二面体碳笼。',
  }, {
    id: 'c60', name: '足球富勒烯', formulaSymbol: 'C', formulaSub: '60', category: 'cage',
    provenance: '真实制备', ringSystem: '5·6 元环', chi: 2,
    summary: '截角二十面体上，十二个五元环由二十个六元环隔开。',
  }, {
    id: 'c70', name: '橄榄球富勒烯', formulaSymbol: 'C', formulaSub: '70', category: 'cage',
    provenance: '真实制备', ringSystem: '5·6 元环', chi: 2,
    summary: '赤道多出的五个六元环拉长碳笼，两端沿五重轴呈镜面对称。',
  }, {
    id: 'c80', name: '二阶对偶富勒烯', formulaSymbol: 'C', formulaSub: '80', category: 'cage',
    provenance: '真实制备', ringSystem: '5·6 元环', chi: 2,
    summary: '二阶二十面体三角网的对偶以三十个六元环连接十二个五元环。',
  }, {
    id: 'c180', name: '三阶对偶富勒烯', formulaSymbol: 'C', formulaSub: '180', category: 'cage',
    provenance: '理论预测', ringSystem: '5·6 元环', chi: 2,
    summary: '三阶细分面片各对应一个碳原子，形成含八十个六元环的碳笼。',
  }, {
    id: 'c240', name: '二阶截角富勒烯', formulaSymbol: 'C', formulaSub: '240', category: 'cage',
    provenance: '理论预测', ringSystem: '5·6 元环', chi: 2,
    summary: '在二阶三角网的每个顶点截角，得到由一百二十二个碳环围成的球壳。',
  }, {
    id: 'c320', name: '四阶对偶富勒烯', formulaSymbol: 'C', formulaSub: '320', category: 'cage',
    provenance: '理论预测', ringSystem: '5·6 元环', chi: 2,
    summary: '四阶细分后取对偶，十二个五元环分布在一百五十个六元环之间。',
  }, {
    id: 'c48', name: '截角立方八面体', formulaSymbol: 'C', formulaSub: '48', category: 'cage',
    provenance: '理论预测', ringSystem: '4·6·8 元环', chi: 2,
    summary: '每个顶点各有一个四元、六元和八元环相接，围成等边阿基米德笼。',
  }, {
    id: 'graphene', name: '石墨烯纳米片', formulaSymbol: 'C', formulaSub: '150', category: 'exotic',
    provenance: '真实制备', ringSystem: '6 元环', chi: 1,
    summary: '六十一枚六元环铺成具有一条外边界的蜂窝状平面薄片。',
  }, {
    id: 'nanocone', name: '单五元环碳纳米锥', formulaSymbol: 'C', formulaSub: '125', category: 'exotic',
    provenance: '真实制备', ringSystem: '5·6 元环', chi: 1,
    summary: '石墨烯移去六十度扇区后卷合，锥顶的五元环连接向外扩展的四圈六元环。',
  }, {
    id: 'biphenylene', name: '联苯烯碳网', formulaSymbol: 'C', formulaSub: '156', category: 'exotic',
    provenance: '真实制备', ringSystem: '4·6·8 元环', chi: 1,
    summary: '2021 年制备的非苯型二维碳网由四、六、八元环组成，图中采用等键长单胞。',
  }, {
    id: 'saddle', name: '双曲七元碳马鞍', formulaSymbol: 'C', formulaSub: '112', category: 'exotic',
    provenance: '理论预测', ringSystem: '7 元环', chi: 1,
    summary: '每个内部顶点有三个七元环相接，双曲铺砌在三叶波浪面上呈现负曲率。',
  }, {
    id: 'nanotube', name: '手性碳纳米管', formulaSymbol: 'CNT', formulaSub: '(n,m)', category: 'manifold',
    provenance: '真实制备', ringSystem: '6 元环', chi: 0, supportsUnroll: true,
    summary: '沿手性向量卷合蜂窝晶格，五十二组可选指数决定管径和手性角。',
  }, {
    id: 'mobius', name: '莫比乌斯带', formulaSymbol: 'C', formulaSub: '216', category: 'manifold',
    provenance: '数学奇观', ringSystem: '6 元环', chi: 0, supportsUnroll: true,
    summary: '六元环带经半周扭转后首尾相接，形成只有一侧和一条边界的曲面。',
  }, {
    id: 'torus', name: '碳纳米甜甜圈', formulaSymbol: 'C', formulaSub: '224', category: 'manifold',
    provenance: '理论预测', ringSystem: '6 元环', chi: 0,
    summary: '蜂窝晶格沿两个周期无缝闭合，在环面上每枚六元环都与六枚邻环共边。',
  }, {
    id: 'endless-graphene', name: '无限石墨烯', formulaSymbol: 'C', formulaSub: '∞', category: 'endless',
    provenance: '数学奇观', ringSystem: '6 元环', chi: 1,
    summary: '从原点向任意方向探索理想蜂窝晶格，六元环随视野延伸。',
  }, {
    id: 'endless-cnt', name: '生长纳米管', formulaSymbol: 'CNT', formulaSub: '∞', category: 'endless',
    provenance: '数学奇观', ringSystem: '6 元环', chi: 0,
    summary: '固定手性指数的蜂窝管周向闭合，随着探索沿管轴逐节生长。',
  },
]
