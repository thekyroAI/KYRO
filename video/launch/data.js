const DATA = {
 "csv": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "csv",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:25:37Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0xd0bf81a953dc513e2e30c78f2fcb0de12e210f4c36005c9376eed18ce5abf360"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:25:37.937Z",
    "observedAt": "2026-12-29T18:25:37.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0xd0bf81a953dc513e2e30c78f2fcb0de12e210f4c36005c9376eed18ce5abf360"
   }
  ],
  "observedAt": "2026-12-29T18:25:37.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "csv",
   "template": "financial_table",
   "recordPath": null,
   "recordCount": 1,
   "returnedCount": 1,
   "records": [
    {
     "ticker": "EXMPL",
     "fiscal_period": "Q4 2025",
     "revenue": "1250000.00"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "fiscal_period",
     "originalName": "Fiscal Period",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "revenue",
     "originalName": "Revenue",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "125000000"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0xf3f84c08a67bc17ab1ad7438300220a0bf56c06fe9cf29b17e75a6842943cd9a",
   "nonce": "0xc640e4c0107e530322af42cde040c0933a3709f7c6028cb2b6752cc7f688732d",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:38Z",
   "expiresAt": "2026-12-29T18:30:38Z",
   "signature": "0x43b7fe629c943013fa243890bcf2d7fe24043b4ed3c5bc78e83330dd96dec7b106ae0cee146a7944fa1211ad2765331d5622f3c1d035d33cb7008e6b2c53f43f1c"
  }
 },
 "xml": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "xml",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:25:37Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0x268ff1ea82900545ed5481804ba087348945ea681a97a3e670735d317d642528"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:25:38.670Z",
    "observedAt": "2026-12-29T18:25:37.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0x268ff1ea82900545ed5481804ba087348945ea681a97a3e670735d317d642528"
   }
  ],
  "observedAt": "2026-12-29T18:25:37.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "xml",
   "template": "financial_table",
   "recordPath": "filings.filing",
   "recordCount": 2,
   "returnedCount": 2,
   "records": [
    {
     "ticker": "EXMPL",
     "net_income": "310000.00"
    },
    {
     "ticker": "SMPLE",
     "net_income": "84500.00"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "net_income",
     "originalName": "NetIncome",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "31000000",
      "8450000"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0x5fc33a3f97c3d1b29ae2b38ccf013981416db8b72468c7570760c30e25b8d29a",
   "nonce": "0x88e424a36c4f34a46974e9a43e8c597279dd33d76fabf3fa802eb1ce74235972",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:38Z",
   "expiresAt": "2026-12-29T18:30:38Z",
   "signature": "0x44a15d0116f6dea1cc2c2d77cef5bc26a437a55244341ce760230fc2074bc7170724c158e714c1b62f2854471b975c8de1b0679e75bf88fd6e57bfd9f1118c071b"
  }
 },
 "api": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "json",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:25:37Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0xe5b19ba5170e5a7db51ffb3e70835c9e4ca1987462b143b01fc0cac233f9c81c"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:25:38.937Z",
    "observedAt": "2026-12-29T18:25:37.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0xe5b19ba5170e5a7db51ffb3e70835c9e4ca1987462b143b01fc0cac233f9c81c"
   }
  ],
  "observedAt": "2026-12-29T18:25:37.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "json",
   "template": "financial_table",
   "recordPath": null,
   "recordCount": 1,
   "returnedCount": 1,
   "records": [
    {
     "ticker": "EXMPL",
     "closing_price": "1234.50"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "closing_price",
     "originalName": "Closing Price",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "123450"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0x55d941cca837692a55d76b649683ea28ed73a34732117432dac4a72749bd620f",
   "nonce": "0x74f31b36a62464540f3412308e6765f3ae510868bca3023159b6dafab6aa0ba7",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:38Z",
   "expiresAt": "2026-12-29T18:30:38Z",
   "signature": "0x4c01a2c1a0b56294de27cd848e7f76b5ce6d2c0bca4f1d32cff13e6946d63f697af4dac9391ac3ce7ecf31ef019b333af1488b51e8e87c8a42510677dc2559351b"
  }
 },
 "quote": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/quote",
  "sourceType": "onchain",
  "request": {
   "symbol": "AAPL",
   "source": "auto"
  },
  "sources": [
   {
    "name": "Chainlink Data Feed",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/address/0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
    "fetchedAt": "2026-12-29T18:25:39.345Z",
    "observedAt": "2026-12-29T17:23:30.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 135,
    "blockNumber": "149251887",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T17:23:30.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "symbol": "AAPL",
   "currency": "USD",
   "price": {
    "decimal": "342.92609356",
    "units": "34292609356",
    "decimals": 8
   },
   "basis": "per_token",
   "provider": "chainlink",
   "feed": "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
   "feedDescription": "Robinhood AAPL / USD",
   "roundId": "18446744073709552812",
   "token": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
   "uiMultiplier": {
    "decimal": "1.00109061696538866",
    "units": "1001090616965388660",
    "decimals": 18
   }
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "feed_matches_symbol",
    "token_matches_symbol",
    "price_positive",
    "oracle_not_paused"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0x6ab1ecb4dc2f3f1dd8aa07bdbc672895accc0d70bbec12b474aee70d3daae6f9",
   "nonce": "0x8ecf1b5c90436646955297099cd967267dbdf8f7e0c696ce551189670c073292",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:39Z",
   "expiresAt": "2026-12-29T18:30:39Z",
   "signature": "0x04e56da53d35b7e1e2d9c96935c0a19b85ebe49aa9c888044d85ff678226ff9c2c46812ae009da1bca7ec377d0a4e3514d8f3f29ec1aa8e5a2af8879c85c25e51c"
  }
 },
 "dex": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/dex/liquidity",
  "sourceType": "onchain",
  "request": {
   "token": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
   "venue": "all",
   "pair": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"
  },
  "sources": [
   {
    "name": "Robinhood Chain",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/token/0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
    "fetchedAt": "2026-12-29T18:25:39.890Z",
    "observedAt": "2026-12-29T18:25:39.000Z",
    "maxAgeSeconds": 120,
    "latencyMs": 311,
    "blockNumber": "149251889",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T18:25:39.000Z",
  "maxAgeSeconds": 120,
  "isStale": false,
  "data": {
   "token": {
    "address": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
    "symbol": "AAPL",
    "name": "Apple \u2022 Robinhood Token",
    "decimals": 18
   },
   "pair": {
    "address": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    "symbol": "USDG",
    "name": "Global Dollar",
    "decimals": 6
   },
   "venues": [
    {
     "venue": "uniswap-v2",
     "status": "ok",
     "poolCount": 1
    },
    {
     "venue": "uniswap-v3",
     "status": "ok",
     "poolCount": 4
    },
    {
     "venue": "uniswap-v4",
     "status": "ok",
     "poolCount": 3
    },
    {
     "venue": "aero",
     "status": "ok",
     "poolCount": 1
    },
    {
     "venue": "ramses",
     "status": "ok",
     "poolCount": 4
    }
   ],
   "pools": [
    {
     "venue": "uniswap-v2",
     "pool": "0xd0bBF7DF4e357eb3D6276df5A5903bD42bBF3647",
     "feePips": 3000,
     "type": "constant_product",
     "activeLiquidity": null,
     "tick": null,
     "price": {
      "decimal": "344.64016460979266926",
      "units": "344640164609792669260",
      "decimals": 18
     },
     "reserves": {
      "token": {
       "decimal": "0.000026453678172776",
       "units": "26453678172776",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.009117",
       "units": "9117",
       "decimals": 6
      }
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x60F3Fe775753Aa7BaAe832f8C113212feeaeBfb2",
     "feePips": 100,
     "type": "concentrated",
     "tick": -158627,
     "reserves": {
      "token": {
       "decimal": "0.000000000000000001",
       "units": "1",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.000002",
       "units": "2",
       "decimals": 6
      }
     },
     "activeLiquidity": "0",
     "price": null
    },
    {
     "venue": "uniswap-v3",
     "pool": "0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D",
     "feePips": 500,
     "type": "concentrated",
     "tick": 217925,
     "reserves": {
      "token": {
       "decimal": "108.48355555184043715",
       "units": "108483555551840437150",
       "decimals": 18
      },
      "pair": {
       "decimal": "45745.220243",
       "units": "45745220243",
       "decimals": 6
      }
     },
     "activeLiquidity": "119672676377733028",
     "price": {
      "decimal": "343.636479926727820053",
      "units": "343636479926727820053",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x783C9bbB765047CFdD2b84b92b2Ca9F11D34b7Ed",
     "feePips": 3000,
     "type": "concentrated",
     "tick": 217944,
     "reserves": {
      "token": {
       "decimal": "45.188596949013827887",
       "units": "45188596949013827887",
       "decimals": 18
      },
      "pair": {
       "decimal": "23186.026382",
       "units": "23186026382",
       "decimals": 6
      }
     },
     "activeLiquidity": "32028388630508384",
     "price": {
      "decimal": "342.970699179000626007",
      "units": "342970699179000626007",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x3714aa8105DE1f384481B425788Af413748C1837",
     "feePips": 10000,
     "type": "concentrated",
     "tick": 217888,
     "reserves": {
      "token": {
       "decimal": "0.51232860789087603",
       "units": "512328607890876030",
       "decimals": 18
      },
      "pair": {
       "decimal": "669.262991",
       "units": "669262991",
       "decimals": 6
      }
     },
     "activeLiquidity": "178756315178865",
     "price": {
      "decimal": "344.891717707918289887",
      "units": "344891717707918289887",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xfc92d9360d3cf2333b1ff0b43122fb230deb83377a7df63d82d0dee8153e1e6c",
     "type": "concentrated",
     "feePips": 500,
     "tick": 218378,
     "reserves": null,
     "price": null,
     "activeLiquidity": "0"
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xc748f4671a867db48b552f6b7650bf3255e05f80f00e3f7aad1b17ccb7898fdb",
     "type": "concentrated",
     "feePips": 3000,
     "tick": 217935,
     "reserves": null,
     "price": {
      "decimal": "343.268875890806873467",
      "units": "343268875890806873467",
      "decimals": 18
     },
     "activeLiquidity": "268967469825336727"
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xda4116b5894ee7479e64eae9276e1a2944ef0e5ce863a299d296a15618deee01",
     "type": "concentrated",
     "feePips": 10000,
     "tick": 217888,
     "reserves": null,
     "price": {
      "decimal": "344.906468028983650681",
      "units": "344906468028983650681",
      "decimals": 18
     },
     "activeLiquidity": "143562663327919"
    },
    {
     "venue": "aero",
     "pool": "0x907a9EA0D9b7c9b3B42A923375BEB9d2C09D794A",
     "feePips": 138,
     "type": "concentrated",
     "tick": 217929,
     "reserves": {
      "token": {
       "decimal": "0.01454512419214824",
       "units": "14545124192148240",
       "decimals": 18
      },
      "pair": {
       "decimal": "4.996141",
       "units": "4996141",
       "decimals": 6
      }
     },
     "activeLiquidity": "269570277735",
     "price": {
      "decimal": "343.4866766002928489",
      "units": "343486676600292848900",
      "decimals": 18
     }
    },
    {
     "venue": "ramses",
     "pool": "0x6f7368F0dd18a4E1db631095363d109E6aDe9293",
     "feePips": 900,
     "type": "concentrated",
     "tick": 217943,
     "reserves": {
      "token": {
       "decimal": "0.66243258204652117",
       "units": "662432582046521170",
       "decimals": 18
      },
      "pair": {
       "decimal": "238.286434",
       "units": "238286434",
       "decimals": 6
      }
     },
     "activeLiquidity": "324482919105581",
     "price": {
      "decimal": "343.01599592391503464",
      "units": "343015995923915034640",
      "decimals": 18
     }
    },
    {
     "venue": "ramses",
     "pool": "0x8f7B279F32885AB2C53BaCbc935958122bC3c204",
     "feePips": 1500,
     "type": "concentrated",
     "tick": 218894,
     "reserves": {
      "token": {
       "decimal": "0.000507189977582424",
       "units": "507189977582424",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.000537",
       "units": "537",
       "decimals": 6
      }
     },
     "activeLiquidity": "0",
     "price": null
    },
    {
     "venue": "ramses",
     "pool": "0xBB29B3975729a8dcfFe750561fBfe7846eBfeceE",
     "type": "liquidity_book",
     "feePips": 2500,
     "activeLiquidity": null,
     "tick": null,
     "price": null,
     "reserves": {
      "token": {
       "decimal": "0",
       "units": "0",
       "decimals": 18
      },
      "pair": {
       "decimal": "0",
       "units": "0",
       "decimals": 6
      }
     }
    },
    {
     "venue": "ramses",
     "pool": "0x6043399B671E90E187A96af64c5DE4dbb86791b2",
     "type": "liquidity_book",
     "feePips": 200,
     "activeLiquidity": null,
     "tick": null,
     "price": null,
     "reserves": {
      "token": {
       "decimal": "0",
       "units": "0",
       "decimals": 18
      },
      "pair": {
       "decimal": "0",
       "units": "0",
       "decimals": 6
      }
     }
    }
   ],
   "reference": {
    "venue": "uniswap-v3",
    "pool": "0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D",
    "price": {
     "decimal": "343.636479926727820053",
     "units": "343636479926727820053",
     "decimals": 18
    },
    "basis": "deepest_pair_balance"
   },
   "oracle": {
    "feed": "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
    "price": {
     "decimal": "342.92609356",
     "units": "34292609356",
     "decimals": 8
    },
    "observedAt": "2026-12-29T17:23:30.000Z",
    "deviationBps": 21
   },
   "coverage": "Uniswap v2 pairs, v3 pools at 4 standard fee tiers, and v4 pools at 4 standard keys without hooks. Aero Slipstream and volatile pools. Ramses v3, volatile classic and DLMM pools. Stable-curve pools are not read.",
   "blockNumber": "149251889"
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "tokens_are_erc20",
    "pools_at_one_block",
    "pool_tokens_match",
    "reference_pools_agree",
    "reference_agrees_with_oracle"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0x71626312e9c920afc1e509069223e01b529196eb5d03cdbe1ac22e95a67180fd",
   "nonce": "0x3c3314a08c4030eff8f77e595256d85bfddda8fab769dbb1dc94e0a5904ab6fe",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:39Z",
   "expiresAt": "2026-12-29T18:30:39Z",
   "signature": "0x1fab982d055fda6eb9ef1f89c0f51b48c357409813dd9d54bc0e78223c7b2e135845f6208b993f88c377220ed7ea18c26c11193c2530a47755a51fb4dc209d491c"
  }
 },
 "wallet": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/wallet/state",
  "sourceType": "onchain",
  "request": {
   "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
   "tokens": []
  },
  "sources": [
   {
    "name": "Robinhood Chain",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/address/0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    "fetchedAt": "2026-12-29T18:25:41.309Z",
    "observedAt": "2026-12-29T18:25:40.000Z",
    "maxAgeSeconds": 120,
    "latencyMs": 1149,
    "blockNumber": "149251895",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T18:25:40.000Z",
  "maxAgeSeconds": 120,
  "isStale": false,
  "data": {
   "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
   "accountType": "contract",
   "delegatedTo": null,
   "transactionCount": 1,
   "native": {
    "symbol": "ETH",
    "balance": {
     "decimal": "31949.749275572815729331",
     "units": "31949749275572815729331",
     "decimals": 18
    }
   },
   "tokens": [
    {
     "address": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
     "status": "ok",
     "kind": "erc20",
     "symbol": "USDG",
     "name": "Global Dollar",
     "balance": {
      "decimal": "10.734346",
      "units": "10734346",
      "decimals": 6
     }
    },
    {
     "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
     "status": "ok",
     "kind": "erc20",
     "symbol": "WETH",
     "name": "WETH",
     "balance": {
      "decimal": "0.173283508854206971",
      "units": "173283508854206971",
      "decimals": 18
     }
    }
   ],
   "tokenCoverage": "USDG, WETH, configured Stock Tokens and requested tokens; other holdings are not listed",
   "recentActivity": {
    "fromBlock": "149241896",
    "toBlock": "149251895",
    "count": 0,
    "transactionCount": 0,
    "incoming": 0,
    "outgoing": 0,
    "transfers": []
   },
   "activityCoverage": "Transfers of the tokens above and of every configured token in the latest 10000 blocks, at most 25 listed. Transfers of ETH, other tokens and failed transactions are not included",
   "blockNumber": "149251895",
   "explorerUrl": "https://robinhoodchain.blockscout.com/address/0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "balances_at_one_block"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "payloadHash": "0xc5187f4cc2d62a4736774b25b2052c6eadb92c655a02d9eb6ef654fde3191e9e",
   "nonce": "0xc014ead94955237a155efbaabe7e2084c8af57f64a772ac4d8480d752378fbf5",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:25:41Z",
   "expiresAt": "2026-12-29T18:30:41Z",
   "signature": "0xc7d2ad57cba80248de9c0c1ea3221fec462d94ff30cefb86ac78468a5dec84907bbc930837bae10116daf90ca82fa364c5b28660ee43cdfcd54fe925d8ed982e1c"
  }
 },
 "receipt": {
  "id": "a89c0ea4-db21-4c46-8ffb-bd1b2e68164f",
  "endpoint": "/v1/quote",
  "sourceType": "onchain",
  "transport": "rest",
  "payloadHash": "0x6ab1ecb4dc2f3f1dd8aa07bdbc672895accc0d70bbec12b474aee70d3daae6f9",
  "nonce": "0x8ecf1b5c90436646955297099cd967267dbdf8f7e0c696ce551189670c073292",
  "signer": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
  "signature": "0x04e56da53d35b7e1e2d9c96935c0a19b85ebe49aa9c888044d85ff678226ff9c2c46812ae009da1bca7ec377d0a4e3514d8f3f29ec1aa8e5a2af8879c85c25e51c",
  "issuedAt": "2026-12-29T18:25:39.000Z",
  "expiresAt": "2026-12-29T18:30:39.000Z",
  "isStale": false,
  "latencyMs": 148,
  "payment": {
   "status": "not_paid"
  },
  "checkpoint": null
 },
 "verify": {
  "signature": {
   "valid": true,
   "expired": false,
   "staleNow": false,
   "recoveredSigner": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "claimedSigner": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "expectedSigner": "0x557295FC4692cD14a7D79f624b711502e998Bb7b",
   "computedPayloadHash": "0x6ab1ecb4dc2f3f1dd8aa07bdbc672895accc0d70bbec12b474aee70d3daae6f9",
   "checks": {
    "schema": true,
    "payloadHash": true,
    "consistency": true,
    "signature": true,
    "signer": true
   },
   "reason": null
  },
  "standing": {
   "status": "free",
   "reason": "Nobody paid for it, as it says itself. If you paid, this is not the response to your payment",
   "expired": false,
   "stale": false
  },
  "receiptId": "a89c0ea4-db21-4c46-8ffb-bd1b2e68164f",
  "paymentReceipt": {
   "status": "not_paid"
  },
  "checkpointProof": {
   "status": "not_checkpointed"
  }
 }
};
