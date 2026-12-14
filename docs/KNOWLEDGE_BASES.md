# 知识库候选清单（P0 初版）

- 版本：2026-11-12
- 状态：**候选清单，未下载**
- 大小口径：GitHub API 的仓库 size（KB 换算），**不是解压后内容体积**；下载阶段会重新测量。
- 许可口径：GitHub API 的 SPDX 识别结果；`NOASSERTION` 表示仓库未识别到明确许可，**默认不下载，需人工核对 LICENSE/README**。
- 使用原则：只下载用户勾选的知识库；不自动批量下载；不把作业/账号数据上传。

| # | 名称 | 链接 | 许可 | Stars | 仓库大小 | 科目 | 格式/说明 | 状态 |
|---|---|---|---:|---:|---:|---|---|---|
| 1 | TU Delft Differential Equations | [链接](https://github.com/TUDelft-PRIME-Books/Differential-Equations) | CC-BY-4.0 | 2 | 0.7 MB | 数学（微分方程） | Markdown/Jupyter 开放教材 | 可用候选 |
| 2 | Axolotl | [链接](https://github.com/Bloomy-Yuki/Axolotl) | MIT | 0 | 3.9 MB | 数学/物理 | RWTH 课程闪卡/笔记/数据 | 可用候选 |
| 3 | Open Physics | [链接](https://github.com/Grufoony/Open_Physics) | BSD-3-Clause | 17 | 25.1 MB | 物理 | 本科/硕士物理笔记、公式 | 可用候选 |
| 4 | mathwiki | [链接](https://github.com/zhaoshenzhai/mathwiki) | MIT | 462 | 37.5 MB | 数学 | 大学数学课程笔记（静态站点） | 可用候选 |
| 5 | HUST-course-notes | [链接](https://github.com/chenx820/HUST-course-notes) | MIT | 14 | 219 MB | 物理/工程 | 课程笔记，体积较大 | 可用候选（按需） |
| 6 | MisselBooks | [链接](https://github.com/emisseldine/MisselBooks) | CC0-1.0 | 3 | 56.7 MB | 数学 | OER 教材 PDF + LaTeX | 可用候选 |
| 7 | PHY293 Chapters 2020 | [链接](https://github.com/PHY293-Grisouard/Chapters-2020) | CC-BY-SA-4.0 | 15 | 69.7 MB | 物理（波动/现代物理） | 课程讲义 | 可用候选（注意 SA） |
| 8 | abrandenberger/course-notes | [链接](https://github.com/abrandenberger/course-notes) | MIT | 39 | 4.3 MB | 数学/计算机 | McGill LaTeX 课程笔记 | 可用候选 |
| 9 | lukepereira/notebooks | [链接](https://github.com/lukepereira/notebooks) | MIT | 24 | 54 MB | 数学/计算机 | 大学/自学笔记 | 可用候选 |
| 10 | Algebrica | [链接](https://github.com/antoniolupetti/algebrica) | NOASSERTION（README 标 CC BY-NC 4.0） | 1099 | 10.5 MB | 数学 | Markdown/LaTeX/JSON 知识库 | **待核对许可**；NC 仅个人使用 |
| 11 | UniversityNotes | [链接](https://github.com/JoachimFavre/UniversityNotes) | NOASSERTION | 161 | 53.9 MB | 数学/物理/CS | EPFL 课程笔记 | **待核对许可，默认不下载** |
| 12 | one-math-book | [链接](https://github.com/bvirrion/one-math-book) | NOASSERTION | 5 | 35.5 MB | 数学 | LaTeX 教材（多语言） | **待核对许可，默认不下载** |
| 13 | Open Data Structures | [链接](https://github.com/patmorin/ods) | NOASSERTION | 1306 | 267.9 MB | 计算机/离散数学 | 开放教材 | **待核对许可，暂不推荐** |
| 14 | Discrete Mathematics Book | [链接](https://github.com/oscarlevin/discrete-book) | NOASSERTION | 291 | 182 MB | 数学（离散） | 开放教材 | **待核对许可，暂不推荐** |

## P0 结论

- 可直接进入候选池（许可明确、体积可接受）：#1-#9。
- 需人工核对许可：#10-#14；在核对前不下载、不打包、不用于分发。
- 下一步（用户批准下载后）：按科目下载到 `userData/knowledge/`，实测解压大小，建立 BM25 索引，记录来源与许可。
