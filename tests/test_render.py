from pathlib import Path
import subprocess
import unittest

import yaml


class ManifestRenderTests(unittest.TestCase):
    def test_deployment_values_reach_file_bridge_and_affine(self):
        root = Path(__file__).resolve().parents[1]
        for domain in ('test-box.heiyu.space', 'team.example.test'):
            with self.subTest(domain=domain):
                rendered = subprocess.check_output([
                    'go', 'run', str(root / 'tests/render-manifest.go'),
                    str(root / 'lzc-manifest.yml'), domain,
                ], text=True)
                manifest = yaml.safe_load(rendered)
                services = manifest['services']
                self.assertEqual(services['affine']['environment']['AFFINE_EXTERNAL_URL'],
                                 'https://affine2.' + domain)
                injects = {rule['id']: rule for rule in manifest['application']['injects']}
                bridge = injects['lazycat-file-bridge']
                self.assertEqual(bridge['on'], 'request')
                self.assertEqual(bridge['do'][0]['params'], {
                    'appDomain': 'affine2.' + domain, 'boxDomain': domain,
                })
                self.assertEqual(injects['open-save-chooser']['on'], 'browser')
