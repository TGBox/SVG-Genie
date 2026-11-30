//! Renders an SVG into a multi-size Windows icon (.ico).

use resvg::{tiny_skia, usvg};

/// Largest edge length the ICO format supports.
pub const MAX_ICON_SIZE: u32 = 256;

fn render(tree: &usvg::Tree, size: u32) -> Result<ico::IconImage, String> {
    let mut pixmap = tiny_skia::Pixmap::new(size, size)
        .ok_or_else(|| format!("Ungültige Icongröße: {size}"))?;
    let drawing = tree.size();
    // Fit the drawing into the square and centre it, keeping its aspect ratio.
    let scale = size as f32 / drawing.width().max(drawing.height());
    let dx = (size as f32 - drawing.width() * scale) / 2.0;
    let dy = (size as f32 - drawing.height() * scale) / 2.0;
    resvg::render(
        tree,
        tiny_skia::Transform::from_row(scale, 0.0, 0.0, scale, dx, dy),
        &mut pixmap.as_mut(),
    );
    // tiny-skia stores premultiplied alpha, ICO expects straight RGBA.
    let rgba = pixmap
        .pixels()
        .iter()
        .flat_map(|pixel| {
            let c = pixel.demultiply();
            [c.red(), c.green(), c.blue(), c.alpha()]
        })
        .collect();
    Ok(ico::IconImage::from_rgba_data(size, size, rgba))
}

/// Returns the bytes of an .ico file with one image per requested size.
pub fn svg_to_ico(svg: &str, sizes: &[u32]) -> Result<Vec<u8>, String> {
    if sizes.is_empty() {
        return Err("Bitte mindestens eine Größe auswählen.".into());
    }
    if let Some(size) = sizes.iter().find(|&&s| s == 0 || s > MAX_ICON_SIZE) {
        return Err(format!("Icons dürfen höchstens {MAX_ICON_SIZE} px groß sein (nicht {size})."));
    }

    let mut options = usvg::Options::default();
    options.fontdb_mut().load_system_fonts();
    let tree = usvg::Tree::from_str(svg, &options)
        .map_err(|e| format!("SVG konnte nicht gerendert werden: {e}"))?;

    let mut sorted = sizes.to_vec();
    sorted.sort_unstable();
    sorted.dedup();

    let mut icon = ico::IconDir::new(ico::ResourceType::Icon);
    for size in sorted {
        let image = render(&tree, size)?;
        let entry = ico::IconDirEntry::encode(&image)
            .map_err(|e| format!("Icon konnte nicht erzeugt werden: {e}"))?;
        icon.add_entry(entry);
    }

    let mut bytes = Vec::new();
    icon.write(&mut bytes).map_err(|e| format!("Icon konnte nicht erzeugt werden: {e}"))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED_SQUARE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></svg>"##;

    #[test]
    fn writes_all_sizes_sorted() {
        let bytes = svg_to_ico(RED_SQUARE, &[32, 16, 32, 48]).unwrap();
        let icon = ico::IconDir::read(std::io::Cursor::new(bytes)).unwrap();
        let sizes: Vec<u32> = icon.entries().iter().map(|e| e.width()).collect();
        assert_eq!(sizes, vec![16, 32, 48]);
    }

    #[test]
    fn renders_colours_unpremultiplied() {
        let bytes = svg_to_ico(RED_SQUARE, &[16]).unwrap();
        let icon = ico::IconDir::read(std::io::Cursor::new(bytes)).unwrap();
        let image = icon.entries()[0].decode().unwrap();
        assert_eq!(&image.rgba_data()[..4], &[255, 0, 0, 255]);
    }

    #[test]
    fn centres_non_square_drawings() {
        let wide = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#00f"/></svg>"##;
        let bytes = svg_to_ico(wide, &[16]).unwrap();
        let icon = ico::IconDir::read(std::io::Cursor::new(bytes)).unwrap();
        let rgba = icon.entries()[0].decode().unwrap().rgba_data().to_vec();
        let alpha_at = |x: usize, y: usize| rgba[(y * 16 + x) * 4 + 3];
        assert_eq!(alpha_at(8, 0), 0, "top row stays transparent");
        assert_eq!(alpha_at(8, 8), 255, "centre is filled");
    }

    #[test]
    fn rejects_invalid_sizes() {
        assert!(svg_to_ico(RED_SQUARE, &[]).is_err());
        assert!(svg_to_ico(RED_SQUARE, &[512]).is_err());
    }

    #[test]
    fn renders_the_real_world_fixtures() {
        for svg in [
            include_str!("../../tests/fixtures/youtube-logotype.svg"),
            include_str!("../../tests/fixtures/youtube-badge.svg"),
            include_str!("../../tests/fixtures/shield-icon.svg"),
        ] {
            let bytes = svg_to_ico(svg, &[16, 32, 256]).unwrap();
            let icon = ico::IconDir::read(std::io::Cursor::new(bytes)).unwrap();
            let image = icon.entries()[2].decode().unwrap();
            assert!(image.rgba_data().chunks(4).any(|p| p[3] > 0), "icon is not empty");
        }
    }
}
