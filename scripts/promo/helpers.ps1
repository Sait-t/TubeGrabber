# Shared palette + drawing helpers for TubeGrab promo images.
Add-Type -AssemblyName System.Drawing

function C([int]$r, [int]$g, [int]$b, [int]$a = 255) { [System.Drawing.Color]::FromArgb($a, $r, $g, $b) }
$script:PINK      = C 255 107 157
$script:PINKDEEP  = C 224 68  124
$script:PINKSOFT  = C 255 214 228
$script:PINKLIGHT = C 255 233 242
$script:BLUE      = C 126 200 227
$script:BLUESOFT  = C 216 240 252
$script:INK       = C 74  43  59
$script:MUTED     = C 122 92  107
$script:WHITE     = C 255 255 255
$script:GREYTXT   = C 160 140 150
$script:TRACK     = C 243 237 240

function RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}
function Fill-Rounded($g, $x, $y, $w, $h, $r, $brush) { $p = RoundedPath $x $y $w $h $r; $g.FillPath($brush, $p); $p.Dispose() }
function Pen-Rounded($g, $x, $y, $w, $h, $r, $pen) { $p = RoundedPath $x $y $w $h $r; $g.DrawPath($pen, $p); $p.Dispose() }
function New-Linear($x1, $y1, $x2, $y2, $c1, $c2) {
  [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.Point]::new([int]$x1, [int]$y1),
    [System.Drawing.Point]::new([int]$x2, [int]$y2), $c1, $c2)
}
function New-Font($size, $bold = $false) {
  $st = [System.Drawing.FontStyle]::Regular
  if ($bold) { $st = [System.Drawing.FontStyle]::Bold }
  [System.Drawing.Font]::new('Segoe UI', [float]$size, $st, [System.Drawing.GraphicsUnit]::Pixel)
}
function Draw-Text($g, $text, $font, $brush, $x, $y) {
  $g.DrawString($text, $font, $brush, [float]$x, [float]$y)
}
function Draw-TextC($g, $text, $font, $brush, $cx, $cy) {
  $fmt = [System.Drawing.StringFormat]::new()
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
  $g.DrawString($text, $font, $brush, [float]$cx, [float]$cy, $fmt)
}
function Draw-Note($g, $cx, $cy, $s, $brush) {
  $hw = $s; $hh = $s * 0.7
  $hx = $cx - $hw * 0.5; $hy = $cy + $s * 0.62 - $hh
  $g.FillEllipse($brush, [float]$hx, [float]$hy, [float]$hw, [float]$hh)
  $sw = [Math]::Max(4.0, $s * 0.14)
  $sx = $hx + $hw - $sw * 0.85
  $stop = $hy - $s * 1.45
  $g.FillRectangle($brush, [float]$sx, [float]$stop, [float]$sw, [float]($hy + $hh * 0.35 - $stop))
  $fp = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $p0 = [System.Drawing.PointF]::new([float]($sx + $sw), [float]$stop)
  $p1 = [System.Drawing.PointF]::new([float]($sx + $sw + $s * 0.45), [float]($stop + $s * 0.10))
  $p2 = [System.Drawing.PointF]::new([float]($sx + $sw + $s * 0.42), [float]($stop + $s * 0.60))
  $p3 = [System.Drawing.PointF]::new([float]($sx + $sw), [float]($stop + $s * 0.5))
  $fp.AddBezier($p0, $p1, $p2, $p3)
  $fp.AddLine($p3, $p0)
  $fp.CloseFigure()
  $g.FillPath($brush, $fp)
  $fp.Dispose()
}
function Draw-Sparkle($g, $cx, $cy, $r, $brush) {
  $k = $r * 0.24
  $pts = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new([float]$cx, [float]($cy - $r)),
    [System.Drawing.PointF]::new([float]($cx + $k), [float]($cy - $k)),
    [System.Drawing.PointF]::new([float]($cx + $r), [float]$cy),
    [System.Drawing.PointF]::new([float]($cx + $k), [float]($cy + $k)),
    [System.Drawing.PointF]::new([float]$cx, [float]($cy + $r)),
    [System.Drawing.PointF]::new([float]($cx - $k), [float]($cy + $k)),
    [System.Drawing.PointF]::new([float]($cx - $r), [float]$cy),
    [System.Drawing.PointF]::new([float]($cx - $k), [float]($cy - $k))
  )
  $g.FillPolygon($brush, $pts)
}
function Draw-CoverRounded($g, $img, $x, $y, $w, $h, $r) {
  $clip = RoundedPath $x $y $w $h $r
  $g.SetClip($clip)
  $ar = $w / $h; $iar = $img.Width / $img.Height
  if ($iar -gt $ar) { $sh = $img.Height; $sw = [int]($sh * $ar); $sx = [int](($img.Width - $sw) / 2); $sy = 0 }
  else { $sw = $img.Width; $sh = [int]($sw / $ar); $sx = 0; $sy = [int](($img.Height - $sh) / 2) }
  $src = [System.Drawing.Rectangle]::new([int]$sx, [int]$sy, [int]$sw, [int]$sh)
  $dst = [System.Drawing.Rectangle]::new([int]$x, [int]$y, [int]$w, [int]$h)
  $g.DrawImage($img, $dst, $src, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()
  $clip.Dispose()
}
function New-Ctx($w, $h) {
  $bmp = [System.Drawing.Bitmap]::new([int]$w, [int]$h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  return @($bmp, $g)
}
function Draw-Backdrop($g, $w, $h) {
  $bg = New-Linear 0 0 $w $h $PINKLIGHT $BLUESOFT
  $g.FillRectangle($bg, 0, 0, $w, $h)
  $bg.Dispose()
  $halo = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(46, 255, 255, 255))
  $g.FillEllipse($halo, [float]($w * 0.78), [float](-140), [float]460, [float]460)
  $g.FillEllipse($halo, [float](-120), [float]($h * 0.7), [float]380, [float]380)
  $g.FillEllipse($halo, [float]($w * 0.55), [float]($h * 0.85), [float]260, [float]260)
  $halo.Dispose()
}
function Save-Png($bmp, $g, $name) {
  $root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
  $dir = Join-Path $root 'assets\store'
  if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  $path = Join-Path $dir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host ("wrote " + $path)
}
