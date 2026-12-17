-- A real step named like a sample screen ("Phone number") used to share the sample's surface,
-- so the sample's made-up daily numbers showed up on it. Give the sample screens (and copies of
-- them) their own surface and move the sample's rows there; the real step keeps its own numbers.
DO $$
DECLARE
  r record;
  fresh uuid;
BEGIN
  CREATE TEMP TABLE sample_nodes ON COMMIT DROP AS
    SELECT n.id FROM design_nodes n
    JOIN design_sources s ON s.id = n.source_id
    WHERE s.external_key LIKE 'LoupeDemo%';
  INSERT INTO sample_nodes
    SELECT n.id FROM design_nodes n WHERE n.linked_node_id IN (SELECT id FROM sample_nodes);

  FOR r IN
    SELECT ps.id, ps.org_id, ps.project_id, ps.name
    FROM product_surfaces ps
    WHERE EXISTS (SELECT 1 FROM mappings m WHERE m.surface_id = ps.id AND m.design_node_id IN (SELECT id FROM sample_nodes))
      AND EXISTS (SELECT 1 FROM mappings m WHERE m.surface_id = ps.id AND m.design_node_id NOT IN (SELECT id FROM sample_nodes))
  LOOP
    INSERT INTO product_surfaces (org_id, project_id, name) VALUES (r.org_id, r.project_id, r.name) RETURNING id INTO fresh;
    UPDATE mappings SET surface_id = fresh
      WHERE surface_id = r.id AND design_node_id IN (SELECT id FROM sample_nodes);
    UPDATE surface_metrics SET surface_id = fresh
      WHERE surface_id = r.id
        AND platform IN ('android', 'ios', 'web')
        AND segment IN ('Salaried', 'Self-employed', 'Student');
  END LOOP;
END $$;
